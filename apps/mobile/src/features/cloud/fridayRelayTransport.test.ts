import {
  encryptedChannel,
  relayOrigin,
  relayWsOrigin,
  type RelaySocketLike,
} from "@t3tools/shared/fridayRelay";
import { expect, it } from "vite-plus/test";

import {
  createFridayRelayTransport,
  createMemoryFridayRelayPairingStore,
} from "./fridayRelayTransport";

function makeInMemoryPair(): [RelaySocketLike, RelaySocketLike, Array<Uint8Array | string>] {
  const wireLog: Array<Uint8Array | string> = [];
  const makeSide = (other: () => RelaySocketLike): RelaySocketLike => {
    const side: RelaySocketLike = {
      binaryType: "arraybuffer",
      bufferedAmount: 0,
      onmessage: null,
      onerror: null,
      onclose: null,
      send(data) {
        if (typeof data === "string") {
          wireLog.push(data);
          queueMicrotask(() => other().onmessage?.({ data }));
          return;
        }
        const bytes =
          data instanceof ArrayBuffer
            ? new Uint8Array(data).slice()
            : new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
        wireLog.push(bytes);
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        queueMicrotask(() => other().onmessage?.({ data: ab }));
      },
      close() {
        queueMicrotask(() => {
          side.onclose?.({});
          other().onclose?.({});
        });
      },
    };
    return side;
  };
  let b!: RelaySocketLike;
  const a = makeSide(() => b);
  b = makeSide(() => a);
  return [a, b, wireLog];
}

it("tunnels HTTP and WebSocket traffic for *.friday.invalid while passing direct URLs untouched", async () => {
  const mac = "aa".repeat(16);
  const secret = "bb".repeat(32);
  const directCalls: Array<string> = [];
  const [phoneWire, macWire, wireLog] = makeInMemoryPair();
  const utf8 = new TextEncoder();

  const macChannel = encryptedChannel(
    macWire,
    { mac, secret },
    {
      role: "mac",
      privateKey: crypto.getRandomValues(new Uint8Array(32)),
      ready: () => {},
      message: ({ header, body }) => {
        if (header.t === "http_req") {
          macChannel.send(
            {
              t: "http_res",
              id: header.id,
              status: 200,
              headers: { "content-type": "application/json" },
            },
            utf8.encode(
              JSON.stringify({ path: header.path, echoed: new TextDecoder().decode(body) }),
            ),
          );
        } else if (header.t === "ws_open") {
          macChannel.send({ t: "ws_opened", id: header.id });
        } else if (header.t === "ws_msg") {
          macChannel.send(
            { t: "ws_msg", id: header.id, kind: "text" },
            utf8.encode(`reply:${new TextDecoder().decode(body)}`),
          );
        }
      },
      closed: () => {},
    },
  );

  const transport = createFridayRelayTransport({
    pairings: createMemoryFridayRelayPairingStore([
      { mac, secret, gateway: "http://127.0.0.1:8080" },
    ]),
    getIdToken: async () => "firebase-id-token",
    openSocket: () => {
      queueMicrotask(() => {
        macWire.onmessage?.({ data: "paired" });
        phoneWire.onmessage?.({ data: "paired" });
      });
      return phoneWire;
    },
    baseFetch: (async (input: RequestInfo | URL) => {
      directCalls.push(String(input));
      return new Response("direct-ok", { status: 200 });
    }) as typeof globalThis.fetch,
  });

  try {
    const directRes = await transport.fetch("http://192.168.1.50:3773/health");
    expect(await directRes.text()).toBe("direct-ok");
    expect(directCalls).toEqual(["http://192.168.1.50:3773/health"]);

    const res = await transport.fetch(`${relayOrigin(mac)}/api/projects`, {
      method: "POST",
      body: "top-secret-query",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: "/api/projects", echoed: "top-secret-query" });

    const wsCtor = transport.wrapWebSocketConstructor(() => {
      throw new Error("Should not call base WebSocket for relay host");
    });
    const sock = wsCtor(`${relayWsOrigin(mac)}/ws?orchestrationProtocol=2`);
    const wsReply = await new Promise<string>((resolve) => {
      sock.addEventListener("open", () => {
        sock.send("rpc-secret-frame");
      });
      sock.addEventListener("message", (event) => {
        resolve(String((event as { data?: unknown }).data));
      });
    });
    expect(wsReply).toBe("reply:rpc-secret-frame");
    sock.close();

    const rawWire = wireLog
      .map((entry) => (typeof entry === "string" ? entry : new TextDecoder().decode(entry)))
      .join("\n");
    expect(rawWire).not.toContain("top-secret-query");
    expect(rawWire).not.toContain("rpc-secret-frame");
  } finally {
    transport.dispose();
    macChannel.close();
  }
});
