import { T, useGT, Var } from "gt-react";
import { ActivityIcon, AlertCircleIcon, ExternalLinkIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import {
  fridayApi,
  type FridayCodexBarOverview,
  type FridayCodexBarRateWindow,
} from "../../../lib/fridayApi";
import { cn } from "../../../lib/utils";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsSection } from "../settingsLayout";
import { errorMessage, FridayErrorRow, FridayLoadingRow } from "./fridayShared";

function formatResetLabel(windowItem: FridayCodexBarRateWindow): string | null {
  if (windowItem.resetDescription) return windowItem.resetDescription;
  if (!windowItem.resetsAt) return null;
  const parsed = Date.parse(windowItem.resetsAt);
  if (Number.isNaN(parsed)) return windowItem.resetsAt;
  return new Date(parsed).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function progressTone(usedPercent: number): string {
  if (usedPercent >= 90) return "bg-destructive";
  if (usedPercent >= 75) return "bg-warning";
  return "bg-foreground/75";
}

export function CodexBarUsageSection({
  overview,
  loading,
  refreshing,
  error,
  onRefresh,
}: {
  readonly overview: FridayCodexBarOverview | null;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const [opening, setOpening] = useState(false);

  const openApp = async () => {
    setOpening(true);
    try {
      await fridayApi.openCodexBar();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not open CodexBar"),
        description: errorMessage(err, gt("Check that CodexBar is installed.")),
      });
    }
    setOpening(false);
  };

  const enabledProviders = (overview?.providers ?? []).filter((provider) => provider.enabled);

  return (
    <SettingsSection
      id="usage-providers"
      title={gt("Usage providers")}
      icon={<ActivityIcon className="size-4 text-muted-foreground" aria-hidden />}
      headerAction={
        <div className="flex items-center gap-1.5">
          {overview?.installed ? (
            <Button size="xs" variant="outline" disabled={opening} onClick={() => void openApp()}>
              {opening ? (
                <Spinner size="xs" />
              ) : (
                <ExternalLinkIcon className="size-3" aria-hidden />
              )}
              <T>Open CodexBar</T>
            </Button>
          ) : null}
          <Button size="xs" variant="ghost" disabled={refreshing} onClick={onRefresh}>
            {refreshing ? <Spinner size="xs" /> : <RefreshCwIcon className="size-3" aria-hidden />}
            <T>Refresh</T>
          </Button>
        </div>
      }
    >
      {loading && !overview ? (
        <FridayLoadingRow label={gt("Loading CodexBar usage...")} />
      ) : error && !overview ? (
        <FridayErrorRow message={error} onRetry={onRefresh} />
      ) : overview ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 sm:px-4">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-medium text-foreground">
                  <T>CodexBar</T>
                </h3>
                <Badge variant={overview.installed ? "success" : "secondary"} size="sm">
                  {overview.installed ? <T>Connected</T> : <T>Not installed</T>}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                <T>Live quota windows and enabled providers from your local CodexBar setup.</T>
              </p>
            </div>
            <span className="font-mono text-2xs text-muted-foreground">
              ~/.config/codexbar/config.json
            </span>
          </div>

          {overview.usageError ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs sm:px-4">
              <div className="flex min-w-0 items-center gap-2 text-destructive-foreground">
                <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 wrap-anywhere">{overview.usageError}</span>
              </div>
              {overview.installed ? (
                <Button size="xs" variant="outline" disabled={refreshing} onClick={onRefresh}>
                  <T>Retry</T>
                </Button>
              ) : null}
            </div>
          ) : null}

          {overview.usage.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 px-3 py-3 sm:grid-cols-2 sm:px-4">
              {overview.usage.map((entry) => (
                <div
                  key={`${entry.provider}:${entry.account ?? ""}`}
                  className="space-y-3 rounded-lg border border-border/50 bg-background/50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground capitalize">
                          {entry.provider}
                        </span>
                        {entry.plan ? (
                          <Badge variant="outline" size="sm">
                            {entry.plan}
                          </Badge>
                        ) : null}
                      </div>
                      {entry.account ? (
                        <p className="truncate text-xs text-muted-foreground">{entry.account}</p>
                      ) : null}
                    </div>
                    {entry.source ? (
                      <Badge variant="secondary" size="sm">
                        {entry.source}
                      </Badge>
                    ) : null}
                  </div>

                  {entry.error ? (
                    <p className="text-xs text-destructive-foreground">{entry.error}</p>
                  ) : entry.windows.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>No active rate windows reported.</T>
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {entry.windows.map((windowItem) => {
                        const clamped = Math.max(
                          0,
                          Math.min(100, Math.round(windowItem.usedPercent)),
                        );
                        const resetLabel = formatResetLabel(windowItem);
                        return (
                          <div key={windowItem.id} className="space-y-1">
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <span className="font-medium text-foreground">
                                {windowItem.label}
                              </span>
                              <span className="font-mono text-foreground tabular-nums">
                                <T>
                                  <Var>{clamped}</Var>% used
                                </T>
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className={cn(
                                  "h-full rounded-full transition-[width]",
                                  progressTone(clamped),
                                )}
                                style={{ width: `${clamped}%` }}
                              />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                              {resetLabel ? (
                                <span>
                                  <T>
                                    Resets <Var>{resetLabel}</Var>
                                  </T>
                                </span>
                              ) : null}
                              {windowItem.paceSummary ? (
                                <span className="truncate">{windowItem.paceSummary}</span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : null}

          <div className="space-y-2 px-3 py-3 sm:px-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">
                <T>Enabled CodexBar providers</T>
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                <T>
                  <Var>{enabledProviders.length}</Var> enabled
                </T>
              </span>
            </div>
            {enabledProviders.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {overview.configExists ? (
                  <T>No providers are enabled in CodexBar.</T>
                ) : (
                  <T>No CodexBar configuration file found.</T>
                )}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {enabledProviders.map((provider) => (
                  <Badge key={provider.id} variant="outline" size="default">
                    <span className="font-medium">{provider.id}</span>
                    {provider.source ? (
                      <span className="text-muted-foreground">{provider.source}</span>
                    ) : null}
                    {provider.accountLabels && provider.accountLabels.length > 0 ? (
                      <span className="text-muted-foreground">
                        ({provider.accountLabels.join(", ")})
                      </span>
                    ) : null}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </SettingsSection>
  );
}
