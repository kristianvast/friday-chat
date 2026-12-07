// @effect-diagnostics globalTimers:off
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import { concatBytes, hexToBytes } from "@noble/hashes/utils";

export const FRIDAY_CLOUD_GATEWAY_URL = "https://gateway.friday.vastveit.dev";
export const FRIDAY_RELAY_MAX_FRAME_BYTES = 4 * 1024 * 1024;
/** Answered by the Mac's relay itself: a one-time pairing code for whoever holds the link key. */
export const FRIDAY_RELAY_PAIR_PATH = "/.friday-relay/pair";
/** The gateway's close reason when no Mac is waiting in the room. */
export const FRIDAY_RELAY_MAC_OFFLINE = "Mac offline";

export interface FridayRelayPairing {
  readonly mac: string;
  readonly secret: string;
  readonly gateway?: string;
}

export interface FridayCloudPairingPayload extends FridayRelayPairing {
  readonly code: string;
}

export type FridayRelayRole = "mac" | "phone";

export type TunnelHeader =
  | {
      readonly t: "http_req";
      readonly id: number;
      readonly method: string;
      readonly path: string;
      readonly headers: Record<string, string>;
    }
  | {
      readonly t: "http_res";
      readonly id: number;
      readonly status: number;
      readonly headers: Record<string, string>;
    }
  | {
      readonly t: "ws_open";
      readonly id: number;
      readonly path: string;
      readonly protocols?: ReadonlyArray<string>;
    }
  | {
      readonly t: "ws_opened";
      readonly id: number;
      readonly protocol?: string;
    }
  | {
      readonly t: "ws_msg";
      readonly id: number;
      readonly kind: "text" | "bin";
    }
  | {
      readonly t: "ws_close";
      readonly id: number;
      readonly code: number;
      readonly reason: string;
    };

export interface TunnelFrame {
  readonly header: TunnelHeader;
  readonly body: Uint8Array;
}

const MAC_HEX = /^[a-f0-9]{32}$/;
const SECRET_HEX = /^[a-f0-9]{64}$/;
const RELAY_HOST = /^([a-f0-9]{32})\.friday\.invalid$/;
const utf8Encode = new TextEncoder();
const utf8Decode = new TextDecoder();
const EMPTY_BYTES = new Uint8Array(0);
const PROTOCOL_LABEL = utf8Encode.encode("friday-agents-relay-v1");
const CONFIRM_AAD: Record<FridayRelayRole, Uint8Array> = {
  phone: utf8Encode.encode("confirm:phone"),
  mac: utf8Encode.encode("confirm:mac"),
};

function isValidGatewayOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost"))
    );
  } catch {
    return false;
  }
}

export function relayOrigin(mac: string): string {
  return `https://${mac}.friday.invalid`;
}

export function relayWsOrigin(mac: string): string {
  return `wss://${mac}.friday.invalid`;
}

export function relayMacFromUrl(input: string | URL): string | null {
  try {
    const url = typeof input === "string" ? new URL(input) : input;
    return RELAY_HOST.exec(url.hostname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function relayGatewayWsUrl(
  gatewayOrigin: string,
  mac: string,
  role: FridayRelayRole,
): string {
  if (!MAC_HEX.test(mac)) throw new Error("Invalid Mac relay id.");
  if (!isValidGatewayOrigin(gatewayOrigin)) throw new Error("Friday Cloud requires HTTPS.");
  const url = new URL("/v1/agents/relay", gatewayOrigin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams({ mac, role }).toString();
  return url.href;
}

export function formatFridayCloudPairingUri(payload: FridayCloudPairingPayload): string {
  if (!MAC_HEX.test(payload.mac) || !SECRET_HEX.test(payload.secret) || !payload.code.trim()) {
    throw new Error("Invalid Friday Cloud pairing payload.");
  }
  const params = new URLSearchParams({
    mac: payload.mac,
    secret: payload.secret,
    code: payload.code.trim(),
  });
  if (payload.gateway && payload.gateway !== FRIDAY_CLOUD_GATEWAY_URL) {
    if (!isValidGatewayOrigin(payload.gateway)) throw new Error("Invalid gateway URL.");
    params.set("gateway", payload.gateway);
  }
  return `friday-cloud://pair?${params.toString()}`;
}

export function parseFridayCloudPairingUri(raw: string): FridayCloudPairingPayload | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("friday-cloud://")) return null;
  try {
    const url = new URL(trimmed);
    const mac = url.searchParams.get("mac")?.toLowerCase() ?? "";
    const secret = url.searchParams.get("secret")?.toLowerCase() ?? "";
    const code = url.searchParams.get("code")?.trim() ?? "";
    const gateway = url.searchParams.get("gateway")?.trim() || undefined;
    if (!MAC_HEX.test(mac) || !SECRET_HEX.test(secret) || !code) return null;
    if (gateway !== undefined && !isValidGatewayOrigin(gateway)) return null;
    return { mac, secret, code, ...(gateway ? { gateway } : {}) };
  } catch {
    return null;
  }
}

function makeDirectionCipher(key: Uint8Array) {
  let counter = 0n;
  const maxCounter = (1n << 63n) - 1n;
  return (aad?: Uint8Array) => {
    if (counter >= maxCounter) throw new Error("Relay session nonce counter exhausted.");
    const nonce = new Uint8Array(12);
    const view = new DataView(nonce.buffer);
    view.setUint32(4, Number((counter >> 32n) & 0xffffffffn), false);
    view.setUint32(8, Number(counter & 0xffffffffn), false);
    counter += 1n;
    return chacha20poly1305(key, nonce, aad);
  };
}

export function handshake(pair: FridayRelayPairing, role: FridayRelayRole, privateKey: Uint8Array) {
  if (!MAC_HEX.test(pair.mac) || !SECRET_HEX.test(pair.secret) || privateKey.byteLength !== 32) {
    throw new Error("Invalid relay handshake inputs.");
  }
  const hello = x25519.getPublicKey(privateKey);
  let finished = false;
  return {
    hello,
    finish(peerPublicKey: Uint8Array) {
      if (finished) throw new Error("Handshake already completed.");
      if (peerPublicKey.byteLength !== 32) throw new Error("Invalid peer public key.");
      finished = true;
      const dh = x25519.getSharedSecret(privateKey, peerPublicKey);
      let allZero = 0;
      for (const byte of dh) allZero |= byte;
      if (allZero === 0) {
        privateKey.fill(0);
        throw new Error("Weak X25519 shared secret.");
      }
      const psk = hexToBytes(pair.secret);
      const ikm = concatBytes(dh, psk);
      const transcript = concatBytes(
        PROTOCOL_LABEL,
        hexToBytes(pair.mac),
        ...(role === "phone" ? [hello, peerPublicKey] : [peerPublicKey, hello]),
      );
      const keys = hkdf(sha256, ikm, undefined, transcript, 64);
      privateKey.fill(0);
      dh.fill(0);
      psk.fill(0);
      ikm.fill(0);
      const txKey = keys.slice(role === "phone" ? 0 : 32, role === "phone" ? 32 : 64);
      const rxKey = keys.slice(role === "mac" ? 0 : 32, role === "mac" ? 32 : 64);
      keys.fill(0);
      const nextTx = makeDirectionCipher(txKey);
      const nextRx = makeDirectionCipher(rxKey);
      const peerRole: FridayRelayRole = role === "phone" ? "mac" : "phone";
      return {
        confirmOut: () => nextTx(CONFIRM_AAD[role]).encrypt(EMPTY_BYTES),
        confirmIn: (bytes: Uint8Array) => {
          if (nextRx(CONFIRM_AAD[peerRole]).decrypt(bytes).byteLength !== 0) {
            throw new Error("Invalid confirmation payload.");
          }
        },
        seal: (bytes: Uint8Array) => nextTx().encrypt(bytes),
        open: (bytes: Uint8Array) => nextRx().decrypt(bytes),
        wipe: () => {
          txKey.fill(0);
          rxKey.fill(0);
        },
      };
    },
  };
}

export function encodeTunnelFrame(
  header: TunnelHeader,
  body: Uint8Array = EMPTY_BYTES,
): Uint8Array {
  const headBytes = utf8Encode.encode(JSON.stringify(header));
  const out = new Uint8Array(4 + headBytes.byteLength + body.byteLength);
  new DataView(out.buffer).setUint32(0, headBytes.byteLength, false);
  out.set(headBytes, 4);
  if (body.byteLength > 0) out.set(body, 4 + headBytes.byteLength);
  return out;
}

export function decodeTunnelFrame(bytes: Uint8Array): TunnelFrame {
  if (bytes.byteLength < 4) throw new Error("Truncated tunnel frame.");
  const headerLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
    0,
    false,
  );
  if (headerLen === 0 || 4 + headerLen > bytes.byteLength) {
    throw new Error("Invalid tunnel header length.");
  }
  const header = JSON.parse(utf8Decode.decode(bytes.subarray(4, 4 + headerLen))) as TunnelHeader;
  return { header, body: bytes.subarray(4 + headerLen) };
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

export interface RelaySocketLike {
  binaryType: string;
  readonly bufferedAmount: number;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string | Uint8Array | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

export function openAuthedRelayWebSocket(url: string, idToken: string): RelaySocketLike {
  const headers = { Authorization: `Bearer ${idToken}` };
  const ctor = globalThis.WebSocket as unknown as new (
    ...args: ReadonlyArray<unknown>
  ) => RelaySocketLike;
  const isReactNative =
    typeof navigator !== "undefined" &&
    (navigator as { readonly product?: string }).product === "ReactNative";
  return isReactNative ? new ctor(url, undefined, { headers }) : new ctor(url, { headers });
}

export function encryptedChannel(
  socket: RelaySocketLike,
  pair: FridayRelayPairing,
  options: {
    readonly role: FridayRelayRole;
    readonly privateKey: Uint8Array;
    readonly ready: () => void;
    readonly message: (frame: TunnelFrame) => void;
    readonly closed: (reason: string) => void;
  },
) {
  const setup = handshake(pair, options.role, options.privateKey);
  let cipher: ReturnType<typeof setup.finish> | undefined;
  let paired = false;
  let confirmed = false;
  let closed = false;
  socket.binaryType = "arraybuffer";
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    cipher?.wipe();
    try {
      socket.close();
    } catch {}
  };
  let gaveUpWaitingForMac = false;
  let timer: ReturnType<typeof setTimeout> | undefined =
    options.role === "phone"
      ? setTimeout(() => {
          gaveUpWaitingForMac = !paired;
          close();
        }, 15_000)
      : undefined;
  socket.onmessage = ({ data }) => {
    try {
      if (!paired && data === "paired") {
        paired = true;
        timer ??= setTimeout(close, 15_000);
        socket.send(setup.hello);
        return;
      }
      const bytes = toBytes(data);
      if (!paired || bytes === null || bytes.byteLength > FRIDAY_RELAY_MAX_FRAME_BYTES) {
        throw new Error("Unexpected relay frame.");
      }
      if (!cipher) {
        cipher = setup.finish(bytes);
        socket.send(cipher.confirmOut());
      } else if (!confirmed) {
        cipher.confirmIn(bytes);
        confirmed = true;
        clearTimeout(timer);
        options.ready();
      } else {
        options.message(decodeTunnelFrame(cipher.open(bytes)));
      }
    } catch {
      close();
    }
  };
  socket.onerror = close;
  socket.onclose = (event) => {
    clearTimeout(timer);
    cipher?.wipe();
    closed = true;
    const reason = (event as { readonly reason?: unknown } | null)?.reason;
    if (typeof reason === "string" && reason.length > 0) options.closed(reason);
    else options.closed(gaveUpWaitingForMac ? FRIDAY_RELAY_MAC_OFFLINE : "");
  };
  return {
    close,
    send(header: TunnelHeader, body: Uint8Array = EMPTY_BYTES) {
      const plain = encodeTunnelFrame(header, body);
      if (
        closed ||
        !confirmed ||
        !cipher ||
        plain.byteLength + 16 > FRIDAY_RELAY_MAX_FRAME_BYTES ||
        socket.bufferedAmount > FRIDAY_RELAY_MAX_FRAME_BYTES * 2
      ) {
        close();
        throw new Error("Friday Cloud connection unavailable.");
      }
      socket.send(cipher.seal(plain));
    },
  };
}
