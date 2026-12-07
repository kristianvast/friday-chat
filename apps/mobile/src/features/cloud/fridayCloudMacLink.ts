import { File, Paths } from "expo-file-system";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  pairEnvironment,
  savedConnectionsByIdAtom,
} from "../../state/use-remote-environment-registry";
import { fridayCloudAccount } from "./fridayCloudAccount";
import { linkMacThroughFridayCloud } from "./fridayCloudAutoConnect";
import { fridayRelayPairingStore, fridayRelayTransport } from "./fridayRelayPairingStore";

/** The last step of linking, kept on disk because this flow has no screen to show a failure on. */
function recordStep(step: string): void {
  try {
    new File(Paths.document, "mac-link.json").write(
      JSON.stringify({ step, at: new Date().toISOString() }),
    );
  } catch {}
}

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
  if (linking) return;
  recordStep("waiting for saved environments");
  linking = savedEnvironmentsLoaded()
    .then(() => {
      recordStep("reading the link key");
      return linkMacThroughFridayCloud({
        contextURL: fridayCloudAccount.contextURL,
        gatewayURL: fridayCloudAccount.gatewayURL,
        getIdToken: () => fridayCloudAccount.getIdToken(),
        fetch: (input, init) => fetch(input, init),
        relayFetch: fridayRelayTransport.fetch,
        pairings: fridayRelayPairingStore,
        savedOrigins: () =>
          Object.values(appAtomRegistry.get(savedConnectionsByIdAtom)).map(
            (connection) => new URL(connection.httpBaseUrl).origin,
          ),
        pair: async (pairingUrl) => {
          recordStep("pairing");
          const outcome = await pairEnvironment(pairingUrl);
          if (!outcome.ok) recordStep(`pairing failed: ${outcome.error ?? "refused"}`);
          return outcome;
        },
      });
    })
    .then(
      (outcome) => {
        if (outcome !== "failed") recordStep(outcome);
      },
      (error: unknown) => {
        recordStep(`failed: ${error instanceof Error ? error.message : String(error)}`);
      },
    )
    .finally(() => {
      linking = null;
    });
}
