import type { FridayRelayPairing } from "@t3tools/shared/fridayRelay";

import { getFridayCloudIdToken } from "./fridayCloudAuth";
import { createFridayRelayTransport, type FridayRelayPairingStore } from "./fridayRelayTransport";

const FRIDAY_RELAY_PAIRINGS_KEY = "friday.cloud.relay-pairings.v1";

let cache: Map<string, FridayRelayPairing> | null = null;
let pendingLoad: Promise<Map<string, FridayRelayPairing>> | null = null;

async function secureStore() {
  return await import("expo-secure-store");
}

async function loadMap(): Promise<Map<string, FridayRelayPairing>> {
  if (cache) return cache;
  if (pendingLoad) return pendingLoad;
  pendingLoad = (async () => {
    const store = await secureStore();
    const raw = await store.getItemAsync(FRIDAY_RELAY_PAIRINGS_KEY);
    const map = new Map<string, FridayRelayPairing>();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (
              typeof item === "object" &&
              item !== null &&
              typeof (item as FridayRelayPairing).mac === "string" &&
              typeof (item as FridayRelayPairing).secret === "string"
            ) {
              const entry = item as FridayRelayPairing;
              map.set(entry.mac, {
                mac: entry.mac,
                secret: entry.secret,
                ...(entry.gateway ? { gateway: entry.gateway } : {}),
              });
            }
          }
        }
      } catch {}
    }
    cache = map;
    return map;
  })().finally(() => {
    pendingLoad = null;
  });
  return pendingLoad;
}

async function saveMap(map: Map<string, FridayRelayPairing>): Promise<void> {
  const store = await secureStore();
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
