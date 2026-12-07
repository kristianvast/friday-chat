// @effect-diagnostics globalTimers:off
import {
  encryptedChannel,
  FRIDAY_CLOUD_GATEWAY_URL,
  FRIDAY_RELAY_MAC_OFFLINE,
  openAuthedRelayWebSocket,
  relayGatewayWsUrl,
  relayMacFromUrl,
  type FridayRelayPairing,
  type RelaySocketLike,
  type TunnelFrame,
} from "@t3tools/shared/fridayRelay";
import type * as Socket from "effect/socket/Socket";

const utf8Encode = new TextEncoder();
const utf8Decode = new TextDecoder();
const HTTP_TIMEOUT_MS = 30_000;

export interface FridayRelayPairingStore {
  readonly get: (mac: string) => Promise<FridayRelayPairing | null>;
  readonly put: (pairing: FridayRelayPairing) => Promise<void>;
  readonly remove: (mac: string) => Promise<void>;
}

export function createMemoryFridayRelayPairingStore(
  initial: ReadonlyArray<FridayRelayPairing> = [],
): FridayRelayPairingStore {
  const map = new Map<string, FridayRelayPairing>(initial.map((entry) => [entry.mac, entry]));
  return {
    get: async (mac) => map.get(mac) ?? null,
    put: async (pairing) => {
      map.set(pairing.mac, pairing);
    },
    remove: async (mac) => {
      map.delete(mac);
    },
  };
}

type EventType = "open" | "message" | "error" | "close";

interface ListenerEntry {
  readonly listener: (event: Socket.WebSocketEvent) => void;
  readonly once: boolean;
}

interface PendingHttp {
  readonly resolve: (response: Response) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

class RelayVirtualWebSocket implements Socket.WebSocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState: number = RelayVirtualWebSocket.CONNECTING;
  readonly #listeners = new Map<EventType, Array<ListenerEntry>>();
  #streamId: number | null = null;
  #tunnel: ActiveTunnel | null = null;
  #pendingClose: { readonly code: number; readonly reason: string } | null = null;

  constructor(
    url: string,
    protocols: ReadonlyArray<string>,
    connectTunnel: () => Promise<ActiveTunnel>,
  ) {
    this.url = url;
    const parsed = new URL(url);
    const path = `${parsed.pathname}${parsed.search}`;
    void connectTunnel()
      .then((tunnel) => {
        if (this.readyState >= RelayVirtualWebSocket.CLOSING) {
          this.#finishClose(this.#pendingClose?.code ?? 1000, this.#pendingClose?.reason ?? "");
          return;
        }
        this.#tunnel = tunnel;
        this.#streamId = tunnel.openWebSocket(path, protocols, this);
      })
      .catch((error: unknown) => {
        this.#dispatch("error", {
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
        this.#finishClose(1006, error instanceof Error ? error.message : "Relay failed");
      });
  }

  addEventListener(
    type: EventType,
    listener: (event: Socket.WebSocketEvent) => void,
    options?: { readonly once?: boolean },
  ): void {
    const list = this.#listeners.get(type) ?? [];
    if (list.some((entry) => entry.listener === listener)) return;
    list.push({ listener, once: options?.once === true });
    this.#listeners.set(type, list);
  }

  removeEventListener(type: EventType, listener: (event: Socket.WebSocketEvent) => void): void {
    const list = this.#listeners.get(type);
    if (!list) return;
    this.#listeners.set(
      type,
      list.filter((entry) => entry.listener !== listener),
    );
  }

  send(data: string | Uint8Array<ArrayBuffer>): void {
    if (this.readyState === RelayVirtualWebSocket.CONNECTING) {
      throw new Error("InvalidStateError: WebSocket is still connecting");
    }
    if (
      this.readyState !== RelayVirtualWebSocket.OPEN ||
      !this.#tunnel ||
      this.#streamId === null
    ) {
      return;
    }
    this.#tunnel.sendWebSocketMessage(this.#streamId, data);
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState >= RelayVirtualWebSocket.CLOSING) return;
    this.readyState = RelayVirtualWebSocket.CLOSING;
    this.#pendingClose = { code, reason };
    if (this.#tunnel && this.#streamId !== null) {
      this.#tunnel.closeWebSocket(this.#streamId, code, reason);
      this.#finishClose(code, reason);
    }
  }

  handleOpened(): void {
    if (this.readyState !== RelayVirtualWebSocket.CONNECTING) return;
    this.readyState = RelayVirtualWebSocket.OPEN;
    this.#dispatch("open", { type: "open" });
  }

  handleMessage(kind: "text" | "bin", body: Uint8Array): void {
    if (this.readyState !== RelayVirtualWebSocket.OPEN) return;
    const data = kind === "text" ? utf8Decode.decode(body) : body.slice();
    this.#dispatch("message", { type: "message", data });
  }

  handleRemoteClose(code: number, reason: string): void {
    this.#finishClose(code, reason);
  }

  #finishClose(code: number, reason: string): void {
    if (this.readyState === RelayVirtualWebSocket.CLOSED) return;
    this.readyState = RelayVirtualWebSocket.CLOSED;
    this.#tunnel = null;
    this.#streamId = null;
    this.#dispatch("close", {
      type: "close",
      code,
      reason,
      wasClean: code === 1000,
    });
  }

  #dispatch(type: EventType, event: Socket.WebSocketEvent & Record<string, unknown>): void {
    const entries = this.#listeners.get(type);
    if (!entries || entries.length === 0) return;
    this.#listeners.set(
      type,
      entries.filter((entry) => !entry.once),
    );
    for (const entry of entries) entry.listener(event);
  }
}

class ActiveTunnel {
  #nextId = 1;
  readonly #httpPending = new Map<number, PendingHttp>();
  readonly #sockets = new Map<number, RelayVirtualWebSocket>();
  readonly #channel: ReturnType<typeof encryptedChannel>;
  #closed = false;

  constructor(
    ws: RelaySocketLike,
    pairing: FridayRelayPairing,
    privateKey: Uint8Array,
    onReady: () => void,
    onClosed: (reason: string) => void,
  ) {
    this.#channel = encryptedChannel(ws, pairing, {
      role: "phone",
      privateKey,
      ready: onReady,
      message: (frame) => this.#onFrame(frame),
      closed: (reason) => {
        if (this.#closed) return;
        this.#closed = true;
        for (const pending of this.#httpPending.values()) {
          clearTimeout(pending.timer);
          pending.reject(new Error("Friday Cloud relay closed before response arrived."));
        }
        this.#httpPending.clear();
        for (const sock of this.#sockets.values()) {
          sock.handleRemoteClose(1006, "Friday Cloud relay disconnected");
        }
        this.#sockets.clear();
        onClosed(reason);
      },
    });
  }

  close(): void {
    this.#channel.close();
  }

  request(
    method: string,
    path: string,
    headers: Record<string, string>,
    body: Uint8Array,
    signal?: AbortSignal | null,
  ): Promise<Response> {
    if (this.#closed) return Promise.reject(new Error("Friday Cloud relay is closed."));
    if (signal?.aborted) return Promise.reject(new Error("Request aborted."));
    const id = this.#nextId++;
    return new Promise<Response>((resolve, reject) => {
      const cleanupAbort = () => signal?.removeEventListener("abort", onAbort);
      const fail = (error: Error) => {
        if (!this.#httpPending.delete(id)) return;
        clearTimeout(timer);
        cleanupAbort();
        reject(error);
      };
      const onAbort = () => fail(new Error("Request aborted."));
      const timer = setTimeout(
        () => fail(new Error("Friday Cloud request timed out.")),
        HTTP_TIMEOUT_MS,
      );

      this.#httpPending.set(id, {
        resolve: (res) => {
          cleanupAbort();
          resolve(res);
        },
        reject: (err) => {
          cleanupAbort();
          reject(err);
        },
        timer,
      });
      signal?.addEventListener("abort", onAbort, { once: true });

      try {
        this.#channel.send({ t: "http_req", id, method, path, headers }, body);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  openWebSocket(
    path: string,
    protocols: ReadonlyArray<string>,
    socket: RelayVirtualWebSocket,
  ): number {
    const id = this.#nextId++;
    this.#sockets.set(id, socket);
    this.#channel.send({
      t: "ws_open",
      id,
      path,
      ...(protocols.length > 0 ? { protocols } : {}),
    });
    return id;
  }

  sendWebSocketMessage(id: number, data: string | Uint8Array): void {
    if (typeof data === "string") {
      this.#channel.send({ t: "ws_msg", id, kind: "text" }, utf8Encode.encode(data));
    } else {
      this.#channel.send({ t: "ws_msg", id, kind: "bin" }, data);
    }
  }

  closeWebSocket(id: number, code: number, reason: string): void {
    this.#sockets.delete(id);
    if (this.#closed) return;
    try {
      this.#channel.send({ t: "ws_close", id, code, reason });
    } catch {}
  }

  #onFrame(frame: TunnelFrame): void {
    const { header, body } = frame;
    switch (header.t) {
      case "http_res": {
        const pending = this.#httpPending.get(header.id);
        if (!pending) return;
        this.#httpPending.delete(header.id);
        clearTimeout(pending.timer);
        const resBody = body.byteLength > 0 ? body.slice() : null;
        pending.resolve(new Response(resBody, { status: header.status, headers: header.headers }));
        return;
      }
      case "ws_opened": {
        this.#sockets.get(header.id)?.handleOpened();
        return;
      }
      case "ws_msg": {
        this.#sockets.get(header.id)?.handleMessage(header.kind, body);
        return;
      }
      case "ws_close": {
        const socket = this.#sockets.get(header.id);
        this.#sockets.delete(header.id);
        socket?.handleRemoteClose(header.code, header.reason);
        return;
      }
      case "http_req":
      case "ws_open":
        return;
    }
  }
}

async function readRequestBytes(input: RequestInfo | URL, init?: RequestInit): Promise<Uint8Array> {
  const body = init?.body;
  if (body === undefined || body === null) {
    if (input instanceof Request && input.body !== null) {
      return new Uint8Array(await input.clone().arrayBuffer());
    }
    return new Uint8Array(0);
  }
  if (typeof body === "string") return utf8Encode.encode(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body))
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof URLSearchParams) return utf8Encode.encode(body.toString());
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    return new Uint8Array(await body.arrayBuffer());
  }
  return new Uint8Array(await new Response(body).arrayBuffer());
}

function collectHeaders(input: RequestInfo | URL, init?: RequestInit): Record<string, string> {
  const merged = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => merged.set(key, value));
  }
  const record: Record<string, string> = {};
  merged.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

export interface CreateFridayRelayTransportOptions {
  readonly pairings: FridayRelayPairingStore;
  readonly getIdToken: () => Promise<string>;
  readonly getRandomBytes?: (count: number) => Uint8Array | Promise<Uint8Array>;
  readonly openSocket?: (url: string, idToken: string) => RelaySocketLike;
  readonly baseFetch?: typeof globalThis.fetch;
}

export function createFridayRelayTransport(options: CreateFridayRelayTransportOptions) {
  const getRandomBytes =
    options.getRandomBytes ?? ((count: number) => crypto.getRandomValues(new Uint8Array(count)));
  const openSocket = options.openSocket ?? openAuthedRelayWebSocket;
  const baseFetch = options.baseFetch ?? globalThis.fetch;
  const tunnels = new Map<string, Promise<ActiveTunnel>>();

  function connectTunnel(mac: string): Promise<ActiveTunnel> {
    const existing = tunnels.get(mac);
    if (existing) return existing;

    const promise = (async () => {
      const pairing = await options.pairings.get(mac);
      if (!pairing) throw new Error("Friday Cloud pairing key is missing for this Mac.");
      const idToken = await options.getIdToken();
      const wsUrl = relayGatewayWsUrl(
        pairing.gateway ?? FRIDAY_CLOUD_GATEWAY_URL,
        pairing.mac,
        "phone",
      );
      const privateKey = await getRandomBytes(32);
      const ws = openSocket(wsUrl, idToken);
      return await new Promise<ActiveTunnel>((resolve, reject) => {
        let settled = false;
        const tunnel = new ActiveTunnel(
          ws,
          pairing,
          privateKey,
          () => {
            if (settled) return;
            settled = true;
            resolve(tunnel);
          },
          (reason) => {
            if (tunnels.get(mac) === promise) tunnels.delete(mac);
            if (!settled) {
              settled = true;
              reject(
                new Error(
                  reason === FRIDAY_RELAY_MAC_OFFLINE
                    ? "Your Mac is not reachable through Friday Cloud. Open Friday Agents Chat on the Mac and check that Friday Cloud access is on."
                    : "Could not reach your Mac through Friday Cloud. Check that this iPhone and the Mac are signed in to the same Friday account.",
                ),
              );
            }
          },
        );
      });
    })().catch((error) => {
      if (tunnels.get(mac) === promise) tunnels.delete(mac);
      throw error;
    });

    tunnels.set(mac, promise);
    return promise;
  }

  const relayFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let rawUrl: string;
    if (typeof input === "string") {
      rawUrl = input;
    } else if (input instanceof URL) {
      rawUrl = input.href;
    } else {
      rawUrl = input.url;
    }
    const mac = relayMacFromUrl(rawUrl);
    if (mac === null) return baseFetch(input, init);
    const url = new URL(rawUrl);
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const headers = collectHeaders(input, init);
    const body = await readRequestBytes(input, init);
    const tunnel = await connectTunnel(mac);
    return tunnel.request(method, `${url.pathname}${url.search}`, headers, body, init?.signal);
  }) as typeof globalThis.fetch;

  const wrapWebSocketConstructor =
    (base: Socket.WebSocketConstructor["Service"]): Socket.WebSocketConstructor["Service"] =>
    (url, socketOptions) => {
      const mac = relayMacFromUrl(url);
      if (mac === null) return base(url, socketOptions);
      let protocols: ReadonlyArray<string> = [];
      if (typeof socketOptions === "string") {
        protocols = [socketOptions];
      } else if (Array.isArray(socketOptions)) {
        protocols = socketOptions;
      }
      return new RelayVirtualWebSocket(url, protocols, () => connectTunnel(mac));
    };

  function dispose(): void {
    for (const pending of tunnels.values()) {
      void pending.then((tunnel) => tunnel.close()).catch(() => undefined);
    }
    tunnels.clear();
  }

  return {
    fetch: relayFetch,
    wrapWebSocketConstructor,
    connectTunnel,
    dispose,
  };
}
