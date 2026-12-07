// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import {
  encryptedChannel,
  formatFridayCloudPairingUri,
  FRIDAY_RELAY_MAX_FRAME_BYTES,
  FRIDAY_RELAY_PAIR_PATH,
  openAuthedRelayWebSocket,
  relayGatewayWsUrl,
  type RelaySocketLike,
  type TunnelFrame,
} from "@t3tools/shared/fridayRelay";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Agent, WebSocket as UndiciWebSocket } from "undici";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { createFridayCloudAccount, type FridayCloudAccount } from "./fridayCloudAccount.ts";
import { FridayError } from "./fridayFiles.ts";

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
]);
const MAX_ACTIVE_SESSIONS = 8;
const MAX_HTTP_BODY_BYTES = FRIDAY_RELAY_MAX_FRAME_BYTES - 32 * 1024;
const utf8Encode = new TextEncoder();
const utf8Decode = new TextDecoder();

interface StoredRelayConfig {
  readonly enabled: boolean;
  readonly mac: string;
  readonly secret: string;
}

export interface FridayCloudRelayStatus {
  readonly enabled: boolean;
  readonly mac: string | null;
  readonly gateway: string;
  readonly accountSignedIn: boolean;
  readonly accountEmail: string | null;
  readonly state: "off" | "connecting" | "connected" | "error";
  readonly activeSessions: number;
  readonly error: string | null;
}

export interface FridayCloudPairingResult {
  readonly pairingUri: string;
  readonly mac: string;
  readonly code: string;
  readonly expiresAt: string;
}

export interface LocalServerTarget {
  readonly host: string;
  readonly port: number;
}

export interface FridayCloudRelayService {
  readonly getStatus: () => FridayCloudRelayStatus;
  readonly setEnabled: (enabled: boolean) => FridayCloudRelayStatus;
  readonly rotateKey: () => FridayCloudRelayStatus;
  readonly createPairing: () => Effect.Effect<FridayCloudPairingResult, FridayError>;
  readonly attachLocalServer: (target: LocalServerTarget) => void;
  readonly dispose: () => void;
}

export class FridayCloudRelay extends Context.Service<FridayCloudRelay, FridayCloudRelayService>()(
  "t3/friday/fridayCloudRelay",
) {}

function generateKeyMaterial(): { readonly mac: string; readonly secret: string } {
  return {
    mac: NodeCrypto.randomBytes(16).toString("hex"),
    secret: NodeCrypto.randomBytes(32).toString("hex"),
  };
}

function readStoredConfig(filePath: string): StoredRelayConfig | null {
  try {
    const parsed = JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as Partial<StoredRelayConfig>;
    if (
      typeof parsed.enabled !== "boolean" ||
      typeof parsed.mac !== "string" ||
      !/^[a-f0-9]{32}$/.test(parsed.mac) ||
      typeof parsed.secret !== "string" ||
      !/^[a-f0-9]{64}$/.test(parsed.secret)
    ) {
      return null;
    }
    return { enabled: parsed.enabled, mac: parsed.mac, secret: parsed.secret };
  } catch {
    return null;
  }
}

function writeStoredConfig(filePath: string, config: StoredRelayConfig): void {
  const tempPath = `${filePath}.tmp.${process.pid}`;
  NodeFS.mkdirSync(NodePath.dirname(filePath), { recursive: true });
  NodeFS.writeFileSync(tempPath, JSON.stringify(config, null, 2), { mode: 0o600 });
  NodeFS.renameSync(tempPath, filePath);
}

function sanitizeLocalPath(rawPath: string): string | null {
  if (!rawPath.startsWith("/") || rawPath.startsWith("//") || /[\r\n]/.test(rawPath)) return null;
  return rawPath;
}

function proxyLocalHttp(
  target: LocalServerTarget,
  mac: string,
  req: {
    readonly method: string;
    readonly path: string;
    readonly headers: Record<string, string>;
    readonly body: Uint8Array;
  },
): Promise<{
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: Uint8Array;
}> {
  return new Promise((resolve) => {
    const safePath = sanitizeLocalPath(req.path);
    if (safePath === null) {
      resolve({
        status: 400,
        headers: { "content-type": "text/plain" },
        body: utf8Encode.encode("Invalid path"),
      });
      return;
    }
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      const lower = key.toLowerCase();
      if (!HOP_BY_HOP_HEADERS.has(lower)) headers[lower] = value;
    }
    headers["host"] = `${mac}.friday.invalid`;
    headers["x-forwarded-proto"] = "https";
    if (req.body.byteLength > 0) headers["content-length"] = String(req.body.byteLength);

    const request = NodeHttp.request(
      {
        hostname: target.host,
        port: target.port,
        method: req.method,
        path: safePath,
        headers,
      },
      (response) => {
        const chunks: Array<Buffer> = [];
        let total = 0;
        let overflow = false;
        response.on("data", (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > MAX_HTTP_BODY_BYTES) {
            overflow = true;
            request.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (overflow) {
            resolve({
              status: 413,
              headers: { "content-type": "text/plain" },
              body: utf8Encode.encode("Response exceeds Friday Cloud relay frame limit."),
            });
            return;
          }
          const outHeaders: Record<string, string> = {};
          for (const [key, value] of Object.entries(response.headers)) {
            const lower = key.toLowerCase();
            if (value === undefined || HOP_BY_HOP_HEADERS.has(lower)) continue;
            outHeaders[lower] = Array.isArray(value) ? value.join(", ") : value;
          }
          const merged = Buffer.concat(chunks);
          resolve({
            status: response.statusCode ?? 502,
            headers: outHeaders,
            body: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength),
          });
        });
      },
    );
    request.on("error", () => {
      resolve({
        status: 502,
        headers: { "content-type": "text/plain" },
        body: utf8Encode.encode("Local Friday server unreachable."),
      });
    });
    if (req.body.byteLength > 0) request.write(req.body);
    request.end();
  });
}

export function createFridayCloudRelayRuntime(options: {
  readonly stateDir: string;
  readonly account?: FridayCloudAccount;
  readonly env?: NodeJS.ProcessEnv;
  readonly openSocket?: (url: string, idToken: string) => RelaySocketLike;
  readonly issuePairingCode: () => Effect.Effect<
    { readonly credential: string; readonly expiresAt: string },
    FridayError
  >;
}): FridayCloudRelayService {
  const env = options.env ?? process.env;
  const account = options.account ?? createFridayCloudAccount({ env });
  const openSocket = options.openSocket ?? openAuthedRelayWebSocket;
  const configPath = NodePath.join(options.stateDir, "friday-cloud-relay.json");

  let config = readStoredConfig(configPath);
  // On by default once the Mac is signed in; a stored choice to turn it off is kept.
  if (
    (env["FRIDAY_CLOUD_RELAY_ENABLED"] === "1" && !config?.enabled) ||
    (config === null && account.readInfo().signedIn)
  ) {
    const material = config ? { mac: config.mac, secret: config.secret } : generateKeyMaterial();
    config = { enabled: true, ...material };
    writeStoredConfig(configPath, config);
  }

  let localTarget: LocalServerTarget | null = null;
  let localDispatcher: Agent | null = null;
  let disposed = false;
  let generation = 0;
  let standbyClose: (() => void) | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 1_000;
  let state: FridayCloudRelayStatus["state"] = config?.enabled ? "connecting" : "off";
  let lastError: string | null = null;
  const activeSessions = new Set<() => void>();

  function getDispatcher(target: LocalServerTarget): Agent {
    if (localDispatcher) return localDispatcher;
    localDispatcher = new Agent({
      connect: (_opts, callback) => {
        const socket = NodeNet.connect({ host: target.host, port: target.port }, () =>
          callback(null, socket),
        );
        socket.once("error", (err) => callback(err, null));
      },
    });
    return localDispatcher;
  }

  function clearStandby() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    const close = standbyClose;
    standbyClose = null;
    close?.();
  }

  function closeAllSessions() {
    for (const close of Array.from(activeSessions)) close();
    activeSessions.clear();
  }

  function scheduleReconnect(gen: number) {
    if (disposed || gen !== generation || !config?.enabled || !localTarget) return;
    if (reconnectTimer) return;
    const delay = backoffMs;
    backoffMs = Math.min(backoffMs * 2, 15_000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectStandby(gen);
    }, delay);
  }

  async function connectStandby(gen: number): Promise<void> {
    if (disposed || gen !== generation || !config?.enabled || !localTarget) return;
    if (standbyClose) return;
    const currentConfig = config;
    const target = localTarget;
    state = "connecting";
    lastError = null;

    let idToken: string;
    try {
      idToken = await account.getIdToken();
    } catch (error) {
      if (disposed || gen !== generation) return;
      state = "error";
      lastError = error instanceof Error ? error.message : "Could not load Friday Cloud token.";
      scheduleReconnect(gen);
      return;
    }
    if (disposed || gen !== generation || !config?.enabled) return;

    const url = relayGatewayWsUrl(account.gatewayUrl(), currentConfig.mac, "mac");
    let ws: RelaySocketLike;
    try {
      ws = openSocket(url, idToken);
    } catch (error) {
      state = "error";
      lastError = error instanceof Error ? error.message : "Could not connect to Friday Cloud.";
      scheduleReconnect(gen);
      return;
    }

    const localSockets = new Map<number, UndiciWebSocket>();
    let promoted = false;
    let channel: ReturnType<typeof encryptedChannel>;
    const closeLocalSockets = () => {
      for (const sock of localSockets.values()) {
        try {
          sock.close();
        } catch {}
      }
      localSockets.clear();
    };
    const closeSession = () => {
      closeLocalSockets();
      channel.close();
    };
    const sendFrame = (header: TunnelFrame["header"], body?: Uint8Array) => {
      try {
        channel.send(header, body);
      } catch {}
    };

    standbyClose = closeSession;

    const handleFrame = (frame: TunnelFrame) => {
      const { header, body } = frame;
      switch (header.t) {
        case "http_req": {
          if (header.method === "POST" && header.path === FRIDAY_RELAY_PAIR_PATH) {
            const reply = (status: number, value: unknown) =>
              sendFrame(
                {
                  t: "http_res",
                  id: header.id,
                  status,
                  headers: { "content-type": "application/json" },
                },
                utf8Encode.encode(JSON.stringify(value)),
              );
            void Effect.runPromise(options.issuePairingCode()).then(
              (issued) => reply(200, issued),
              () => reply(500, { error: "Could not issue pairing code." }),
            );
            return;
          }
          void proxyLocalHttp(target, currentConfig.mac, {
            method: header.method,
            path: header.path,
            headers: header.headers,
            body,
          }).then((res) => {
            sendFrame(
              { t: "http_res", id: header.id, status: res.status, headers: res.headers },
              res.body,
            );
          });
          return;
        }
        case "ws_open": {
          const safePath = sanitizeLocalPath(header.path);
          if (safePath === null) {
            sendFrame({ t: "ws_close", id: header.id, code: 1008, reason: "Invalid path" });
            return;
          }
          const wsUrl = `ws://${currentConfig.mac}.friday.invalid${safePath}`;
          const localWs = new UndiciWebSocket(wsUrl, {
            dispatcher: getDispatcher(target),
            ...(header.protocols && header.protocols.length > 0
              ? { protocols: [...header.protocols] }
              : {}),
            headers: { "X-Forwarded-Proto": "https" },
          });
          localWs.binaryType = "arraybuffer";
          localSockets.set(header.id, localWs);
          localWs.onopen = () => {
            sendFrame({
              t: "ws_opened",
              id: header.id,
              ...(localWs.protocol ? { protocol: localWs.protocol } : {}),
            });
          };
          localWs.onmessage = (event) => {
            if (typeof event.data === "string") {
              sendFrame(
                { t: "ws_msg", id: header.id, kind: "text" },
                utf8Encode.encode(event.data),
              );
            } else if (event.data instanceof ArrayBuffer) {
              sendFrame({ t: "ws_msg", id: header.id, kind: "bin" }, new Uint8Array(event.data));
            }
          };
          localWs.onerror = () => {};
          localWs.onclose = (event) => {
            localSockets.delete(header.id);
            sendFrame({
              t: "ws_close",
              id: header.id,
              code: event.code || 1000,
              reason: event.reason || "",
            });
          };
          return;
        }
        case "ws_msg": {
          const localWs = localSockets.get(header.id);
          if (!localWs || localWs.readyState !== UndiciWebSocket.OPEN) return;
          if (header.kind === "text") localWs.send(utf8Decode.decode(body));
          else localWs.send(body);
          return;
        }
        case "ws_close": {
          const localWs = localSockets.get(header.id);
          localSockets.delete(header.id);
          if (localWs) {
            try {
              localWs.close(header.code || 1000, header.reason || "");
            } catch {}
          }
          return;
        }
        case "http_res":
        case "ws_opened":
          return;
      }
    };

    channel = encryptedChannel(
      ws,
      { mac: currentConfig.mac, secret: currentConfig.secret },
      {
        role: "mac",
        privateKey: new Uint8Array(NodeCrypto.randomBytes(32)),
        ready: () => {
          backoffMs = 1_000;
          if (gen === generation) state = "connected";
        },
        message: handleFrame,
        closed: () => {
          closeLocalSockets();
          if (promoted) {
            activeSessions.delete(closeSession);
            if (activeSessions.size < MAX_ACTIVE_SESSIONS && !standbyClose) {
              void connectStandby(gen);
            }
          } else {
            standbyClose = null;
            if (gen === generation && config?.enabled) {
              state = "connecting";
              scheduleReconnect(gen);
            }
          }
        },
      },
    );

    const originalOnMessage = ws.onmessage;
    ws.onmessage = (event) => {
      if (!promoted && event.data === "paired") {
        promoted = true;
        standbyClose = null;
        activeSessions.add(closeSession);
        backoffMs = 1_000;
        if (gen === generation && activeSessions.size < MAX_ACTIVE_SESSIONS) {
          void connectStandby(gen);
        }
      }
      originalOnMessage?.(event);
    };

    if ("onopen" in ws) {
      (ws as { onopen: (() => void) | null }).onopen = () => {
        if (gen === generation) {
          backoffMs = 1_000;
          state = "connected";
          lastError = null;
        }
      };
    }
  }

  function getStatus(): FridayCloudRelayStatus {
    const info = account.readInfo();
    return {
      enabled: config?.enabled ?? false,
      mac: config?.mac ?? null,
      gateway: info.gatewayUrl,
      accountSignedIn: info.signedIn,
      accountEmail: info.email,
      state: config?.enabled ? state : "off",
      activeSessions: activeSessions.size,
      error: config?.enabled ? lastError : null,
    };
  }

  function setEnabled(enabled: boolean): FridayCloudRelayStatus {
    const material = config ? { mac: config.mac, secret: config.secret } : generateKeyMaterial();
    config = { enabled, ...material };
    writeStoredConfig(configPath, config);
    generation += 1;
    clearStandby();
    if (!enabled) {
      closeAllSessions();
      state = "off";
      lastError = null;
    } else {
      backoffMs = 1_000;
      state = "connecting";
      lastError = null;
      void connectStandby(generation);
    }
    return getStatus();
  }

  function rotateKey(): FridayCloudRelayStatus {
    const enabled = config?.enabled ?? false;
    config = { enabled, ...generateKeyMaterial() };
    writeStoredConfig(configPath, config);
    generation += 1;
    clearStandby();
    closeAllSessions();
    if (enabled) {
      backoffMs = 1_000;
      state = "connecting";
      lastError = null;
      void connectStandby(generation);
    }
    return getStatus();
  }

  const createPairing: FridayCloudRelayService["createPairing"] = Effect.fn("createPairing")(
    function* () {
      if (!config?.enabled) {
        return yield* new FridayError({
          status: 400,
          detail: "Turn on Friday Cloud access first.",
        });
      }
      const issued = yield* options.issuePairingCode();
      const gateway = account.gatewayUrl();
      return {
        pairingUri: formatFridayCloudPairingUri({
          mac: config.mac,
          secret: config.secret,
          code: issued.credential,
          gateway,
        }),
        mac: config.mac,
        code: issued.credential,
        expiresAt: issued.expiresAt,
      };
    },
  );

  function attachLocalServer(target: LocalServerTarget) {
    localTarget = target;
    if (config?.enabled) {
      void connectStandby(generation);
    }
  }

  function dispose() {
    disposed = true;
    generation += 1;
    clearStandby();
    closeAllSessions();
    if (localDispatcher) {
      void localDispatcher.close();
      localDispatcher = null;
    }
  }

  return {
    getStatus,
    setEnabled,
    rotateKey,
    createPairing,
    attachLocalServer,
    dispose,
  };
}

export const layer = Layer.effect(
  FridayCloudRelay,
  Effect.gen(function* () {
    const serverConfig = yield* ServerConfig.ServerConfig;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    return yield* Effect.acquireRelease(
      Effect.sync(() =>
        createFridayCloudRelayRuntime({
          stateDir: serverConfig.stateDir,
          issuePairingCode: () =>
            auth.issuePairingCredential({ label: "Friday Cloud" }).pipe(
              Effect.map((issued) => ({
                credential: issued.credential,
                expiresAt: DateTime.formatIso(issued.expiresAt),
              })),
              Effect.mapError(
                () => new FridayError({ status: 500, detail: "Could not issue pairing code." }),
              ),
            ),
        }),
      ),
      (service) => Effect.sync(() => service.dispose()),
    );
  }),
);
