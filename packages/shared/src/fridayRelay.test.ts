import { expect, it, vi } from "vite-plus/test";
import {
  decodeTunnelFrame,
  encryptedChannel,
  FRIDAY_RELAY_MAC_OFFLINE,
  encodeTunnelFrame,
  formatFridayCloudPairingUri,
  handshake,
  parseFridayCloudPairingUri,
  relayGatewayWsUrl,
  relayMacFromUrl,
  relayOrigin,
  type RelaySocketLike,
} from "./fridayRelay.ts";

it("binds ephemeral keys, roles, pairing secret, key confirmation, and frame order", () => {
  const pair = { mac: "12".repeat(16), secret: "34".repeat(32) };
  const random = () => crypto.getRandomValues(new Uint8Array(32));
  const phone = handshake(pair, "phone", random());
  const mac = handshake(pair, "mac", random());
  const impostor = handshake({ ...pair, secret: "56".repeat(32) }, "mac", random());

  const p = phone.finish(mac.hello);
  const m = mac.finish(phone.hello);
  const imp = impostor.finish(phone.hello);

  const pConfirm = p.confirmOut();
  const mConfirm = m.confirmOut();
  expect(() => m.confirmIn(pConfirm)).not.toThrow();
  expect(() => p.confirmIn(mConfirm)).not.toThrow();
  expect(() => imp.confirmIn(pConfirm)).toThrow();

  const plain = new TextEncoder().encode("private project");
  const frame = p.seal(plain);
  expect(m.open(frame)).toEqual(plain);
  expect(() => m.open(frame)).toThrow();
  expect(() => p.open(frame)).toThrow();
  const tampered = frame.slice();
  tampered[0] = (tampered[0] ?? 0) ^ 0xff;
  expect(() => m.open(tampered)).toThrow();
});

it("round-trips pairing URIs, relay origins, and multiplexed binary frames", () => {
  const mac = "ab".repeat(16);
  const secret = "cd".repeat(32);
  const uri = formatFridayCloudPairingUri({
    mac,
    secret,
    code: "PAIR-CODE-123",
    gateway: "http://127.0.0.1:8080",
  });
  expect(parseFridayCloudPairingUri(uri)).toEqual({
    mac,
    secret,
    code: "PAIR-CODE-123",
    gateway: "http://127.0.0.1:8080",
  });
  expect(parseFridayCloudPairingUri("friday-cloud://pair?mac=bad&secret=bad&code=x")).toBeNull();
  expect(relayMacFromUrl(relayOrigin(mac))).toBe(mac);
  expect(relayMacFromUrl("https://example.com")).toBeNull();
  expect(relayGatewayWsUrl("https://gateway.friday.vastveit.dev", mac, "phone")).toBe(
    `wss://gateway.friday.vastveit.dev/v1/agents/relay?mac=${mac}&role=phone`,
  );

  const body = new Uint8Array([1, 2, 3, 4]);
  const encoded = encodeTunnelFrame(
    { t: "http_res", id: 7, status: 200, headers: { "content-type": "application/octet-stream" } },
    body,
  );
  const decoded = decodeTunnelFrame(encoded);
  expect(decoded.header).toEqual({
    t: "http_res",
    id: 7,
    status: 200,
    headers: { "content-type": "application/octet-stream" },
  });
  expect(decoded.body).toEqual(body);
});

it("tells a phone why its link closed: the Mac never joined, the gateway's reason, or nothing known", () => {
  const open = () => {
    const reasons: Array<string> = [];
    const socket: RelaySocketLike = {
      binaryType: "",
      bufferedAmount: 0,
      onmessage: null,
      onerror: null,
      onclose: null,
      send() {},
      close() {
        socket.onclose?.({});
      },
    };
    encryptedChannel(
      socket,
      { mac: "12".repeat(16), secret: "34".repeat(32) },
      {
        role: "phone",
        privateKey: crypto.getRandomValues(new Uint8Array(32)),
        ready: () => {},
        message: () => {},
        closed: (reason) => reasons.push(reason),
      },
    );
    return { socket, reasons };
  };

  vi.useFakeTimers();
  try {
    const waiting = open();
    vi.advanceTimersByTime(15_000);
    expect(waiting.reasons).toEqual([FRIDAY_RELAY_MAC_OFFLINE]);

    const busy = open();
    busy.socket.onclose?.({ reason: "Relay busy" });
    expect(busy.reasons).toEqual(["Relay busy"]);

    const refused = open();
    refused.socket.onclose?.({});
    expect(refused.reasons).toEqual([""]);
  } finally {
    vi.useRealTimers();
  }
});
