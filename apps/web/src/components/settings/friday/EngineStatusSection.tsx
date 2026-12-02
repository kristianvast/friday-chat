import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { CpuIcon, DownloadCloudIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { fridayApi, type FridayEngineStatus } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsRow, SettingsSection } from "../settingsLayout";
import {
  asyncResultError,
  errorMessage,
  FridayErrorRow,
  FridayLoadingRow,
  useFridayRead,
} from "./fridayShared";

export function EngineStatusSection({ onSynced }: { readonly onSynced: () => void }) {
  const gt = useGT();
  const [statusResult, refresh] = useFridayRead("engine-status", () => fridayApi.getEngineStatus());
  const [syncedStatus, setSyncedStatus] = useState<FridayEngineStatus | null>(null);
  const [syncingMode, setSyncingMode] = useState<"local" | "upstream" | null>(null);

  const loadedStatus = AsyncResult.isSuccess(statusResult) ? statusResult.value : null;
  const status = syncedStatus ?? loadedStatus;
  const loading = statusResult.waiting || AsyncResult.isInitial(statusResult);
  const error = asyncResultError(statusResult, gt("Could not inspect Friday Engine status."));

  const runSync = async (updateUpstream: boolean) => {
    setSyncingMode(updateUpstream ? "upstream" : "local");
    try {
      const next = await fridayApi.syncEngine(updateUpstream);
      setSyncedStatus(next);
      toastManager.add({
        type: "success",
        title: updateUpstream ? gt("Engine updated from upstream.") : gt("Local engine synced."),
      });
      onSynced();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Engine sync failed"),
        description: errorMessage(err, gt("Could not sync engine.")),
      });
    }
    setSyncingMode(null);
  };

  const busy = syncingMode !== null || status?.syncing === true;

  return (
    <SettingsSection
      title={gt("Friday Engine (OmO Native)")}
      icon={<CpuIcon className="size-4 text-muted-foreground" aria-hidden />}
      headerAction={
        status ? (
          <Badge variant={status.available ? "success" : "warning"} size="sm">
            {busy ? <T>Syncing</T> : status.available ? <T>Available</T> : <T>Unavailable</T>}
          </Badge>
        ) : null
      }
    >
      {loading && !status ? (
        <FridayLoadingRow label={gt("Checking native engine binary...")} />
      ) : error && !status ? (
        <FridayErrorRow message={error} onRetry={refresh} />
      ) : status ? (
        <>
          <SettingsRow
            title={gt("Binary path")}
            description={<span className="font-mono text-2xs break-all">{status.binaryPath}</span>}
            control={
              <span className="font-mono text-xs text-muted-foreground">
                {status.version ?? <T>No version reported</T>}
              </span>
            }
          />
          <SettingsRow
            title={gt("Engine sync")}
            description={gt(
              "Rebuild or refresh the local native engine runtime and upstream definitions.",
            )}
            control={
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void runSync(false)}
                >
                  {syncingMode === "local" ? (
                    <Spinner size="xs" />
                  ) : (
                    <RefreshCwIcon className="size-3" aria-hidden />
                  )}
                  <T>Sync Local Engine</T>
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  disabled={busy}
                  onClick={() => void runSync(true)}
                >
                  {syncingMode === "upstream" ? (
                    <Spinner size="xs" />
                  ) : (
                    <DownloadCloudIcon className="size-3" aria-hidden />
                  )}
                  <T>Update from Upstream</T>
                </Button>
              </div>
            }
          />
        </>
      ) : null}
    </SettingsSection>
  );
}
