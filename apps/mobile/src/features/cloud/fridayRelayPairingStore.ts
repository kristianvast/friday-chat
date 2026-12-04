import type { FridayRelayPairing } from "@t3tools/shared/fridayRelay";

import { getFridayCloudIdToken } from "./fridayCloudAuth";
import { createFridayRelayTransport, type FridayRelayPairingStore } from "./fridayRelayTransport";

const FRIDAY_RELAY_PAIRINGS_KEY = "friday.cloud.relay-pairings.v1";

let cache: Map<string, FridayRelayPairing> | null = null;
let pendingLoad: Promise<Map<string, FridayRelayPairing>> | null = null;

async function loadMap(): Promise<Map<string, FridayRelayPairing>> {
  if (cache) return cache;
  if (pendingLoad) return pendingLoad;
  pendingLoad = (async () => {
    const store = await import("expo-secure-store");
    const raw = await store.getItemAsync(FRIDAY_RELAY_PAIRINGS_KEY);
    const map = new Map<string, FridayRelayPairing>();
    if (raw) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item !== "object" || item === null) continue;
          const { mac, secret, gateway } = item as Partial<FridayRelayPairing>;
          if (typeof mac !== "string" || typeof secret !== "string") continue;
          map.set(mac, gateway ? { mac, secret, gateway } : { mac, secret });
        }
      }
    }
    cache = map;
    return map;
  })().finally(() => {
    pendingLoad = null;
  });
  return pendingLoad;
}

async function saveMap(map: Map<string, FridayRelayPairing>): Promise<void> {
  const store = await import("expo-secure-store");
  await store.setItemAsync(FRIDAY_RELAY_PAIRINGS_KEY, JSON.stringify([...map.values()]));
}

export const fridayRelayPairingStore: FridayRelayPairingStore = {
  async get(mac) {
    return (await loadMap()).get(mac) ?? null;
  },
  async put(pairing) {
    const map = await loadMap();
    map.set(pairing.mac, pairing);
    await saveMap(map);
  },
  async remove(mac) {
    const map = await loadMap();
    map.delete(mac);
    await saveMap(map);
  },
};

async function randomBytesAsync(count: number): Promise<Uint8Array> {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    return globalThis.crypto.getRandomValues(new Uint8Array(count));
  }
  const cryptoMod = await import("expo-crypto");
  return cryptoMod.getRandomBytesAsync(count);
}

export const fridayRelayTransport = createFridayRelayTransport({
  pairings: fridayRelayPairingStore,
  getIdToken: getFridayCloudIdToken,
  getRandomBytes: randomBytesAsync,
  baseFetch: fetch,
});
