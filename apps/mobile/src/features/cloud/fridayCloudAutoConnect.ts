import {
  FRIDAY_CLOUD_GATEWAY_URL,
  FRIDAY_RELAY_PAIR_PATH,
  relayOrigin,
  type FridayRelayPairing,
} from "@t3tools/shared/fridayRelay";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";

import type { FridayRelayPairingStore } from "./fridayRelayTransport";

const MAC_HEX = /^[a-f0-9]{32}$/;
const SECRET_HEX = /^[a-f0-9]{64}$/;

export type MacLinkOutcome = "linked" | "kept" | "none" | "failed";

export interface MacLinkDeps {
  readonly contextURL: string;
  readonly gatewayURL: string;
  readonly getIdToken: () => Promise<string>;
  readonly fetch: typeof globalThis.fetch;
  readonly relayFetch: typeof globalThis.fetch;
  readonly pairings: FridayRelayPairingStore;
  readonly savedOrigins: () => ReadonlyArray<string>;
  readonly pair: (pairingUrl: string) => Promise<{ readonly ok: boolean }>;
}

async function readMacLink(deps: MacLinkDeps): Promise<FridayRelayPairing | null> {
  const response = await deps.fetch(`${deps.contextURL.replace(/\/+$/, "")}/v1/context/relay`, {
    headers: { Authorization: `Bearer ${await deps.getIdToken()}` },
  });
  if (!response.ok) return null;
  const link = (await response.json()) as { readonly mac?: unknown; readonly secret?: unknown };
  if (typeof link.mac !== "string" || !MAC_HEX.test(link.mac)) return null;
  if (typeof link.secret !== "string" || !SECRET_HEX.test(link.secret)) return null;
  return deps.gatewayURL === FRIDAY_CLOUD_GATEWAY_URL
    ? { mac: link.mac, secret: link.secret }
    : { mac: link.mac, secret: link.secret, gateway: deps.gatewayURL };
}

/**
 * Connects this iPhone to the signed-in user's Mac with no QR: the Mac's link key comes from the
 * user's context vault, and the Mac's relay hands out the one-time pairing code over that link.
 */
export async function linkMacThroughFridayCloud(deps: MacLinkDeps): Promise<MacLinkOutcome> {
  const link = await readMacLink(deps);
  if (link === null) return "none";
  await deps.pairings.put(link);
  const origin = relayOrigin(link.mac);
  if (deps.savedOrigins().includes(origin)) return "kept";

  const response = await deps.relayFetch(`${origin}${FRIDAY_RELAY_PAIR_PATH}`, { method: "POST" });
  if (!response.ok) return "failed";
  const issued = (await response.json()) as { readonly credential?: unknown };
  if (typeof issued.credential !== "string" || issued.credential.length === 0) return "failed";
  const pairingUrl = setPairingTokenOnUrl(new URL(origin), issued.credential).toString();
  return (await deps.pair(pairingUrl)).ok ? "linked" : "failed";
}
