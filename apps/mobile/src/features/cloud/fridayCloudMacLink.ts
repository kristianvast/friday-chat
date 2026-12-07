import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  pairEnvironment,
  savedConnectionsByIdAtom,
} from "../../state/use-remote-environment-registry";
import { fridayCloudAccount } from "./fridayCloudAccount";
import { linkMacThroughFridayCloud } from "./fridayCloudAutoConnect";
import { fridayRelayPairingStore, fridayRelayTransport } from "./fridayRelayPairingStore";

function savedEnvironmentsLoaded(): Promise<void> {
  return new Promise((resolve) => {
    const stop = appAtomRegistry.subscribe(
      environmentCatalog.catalogValueAtom,
      (catalog) => {
        if (!catalog.isReady) return;
        queueMicrotask(() => stop());
        resolve();
      },
      { immediate: true },
    );
  });
}

let linking: Promise<void> | null = null;

export function connectMacThroughFridayCloud(): void {
  linking ??= savedEnvironmentsLoaded()
    .then(() =>
      linkMacThroughFridayCloud({
        contextURL: fridayCloudAccount.contextURL,
        gatewayURL: fridayCloudAccount.gatewayURL,
        getIdToken: () => fridayCloudAccount.getIdToken(),
        fetch,
        relayFetch: fridayRelayTransport.fetch,
        pairings: fridayRelayPairingStore,
        savedOrigins: () =>
          Object.values(appAtomRegistry.get(savedConnectionsByIdAtom)).map(
            (connection) => new URL(connection.httpBaseUrl).origin,
          ),
        pair: pairEnvironment,
      }),
    )
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      linking = null;
    });
}
