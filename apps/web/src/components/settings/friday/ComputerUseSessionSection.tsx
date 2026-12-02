import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CameraIcon,
  CheckIcon,
  MonitorPlayIcon,
  PauseIcon,
  PlayIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import type { FridayComputerUseStatus } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { SettingsSection } from "../settingsLayout";

type SessionAction = "start" | "pause" | "resume" | "stop" | "capture" | "approve" | "deny";

function sessionBadge(state: FridayComputerUseStatus["session"]["state"]) {
  switch (state) {
    case "running":
      return { label: msg("Running"), variant: "success" as const };
    case "paused":
      return { label: msg("Paused"), variant: "warning" as const };
    case "waiting_approval":
      return { label: msg("Waiting approval"), variant: "warning" as const };
    default:
      return { label: msg("Idle"), variant: "outline" as const };
  }
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function ComputerUseSessionSection({
  status,
  busyAction,
  onAction,
}: {
  readonly status: FridayComputerUseStatus;
  readonly busyAction: SessionAction | null;
  readonly onAction: (action: SessionAction, goal?: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [goalDraft, setGoalDraft] = useState(status.session.goal ?? "");
  const { state, goal, pendingApproval } = status.session;
  const badge = sessionBadge(state);
  const busy = busyAction !== null;
  const isIdle = state === "idle";

  return (
    <SettingsSection
      title={gt("Computer Use Session")}
      icon={<MonitorPlayIcon className="size-4 text-muted-foreground" aria-hidden />}
      headerAction={
        <Badge variant={badge.variant} size="sm">
          {m(badge.label)}
        </Badge>
      }
    >
      <div className="space-y-3 px-3 py-3 sm:px-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            size="compact"
            value={isIdle ? goalDraft : (goal ?? "")}
            disabled={!isIdle || busy}
            placeholder={gt("Describe what Friday should do on screen...")}
            onChange={(event) => setGoalDraft(event.target.value)}
            className="sm:flex-1"
            aria-label={gt("Computer use session goal")}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {isIdle ? (
              <Button
                size="compact"
                variant="default"
                disabled={busy}
                onClick={() => onAction("start", goalDraft.trim() || undefined)}
              >
                {busyAction === "start" ? (
                  <Spinner size="xs" />
                ) : (
                  <PlayIcon className="size-3.5" aria-hidden />
                )}
                <T>Start</T>
              </Button>
            ) : null}
            {state === "running" ? (
              <Button
                size="compact"
                variant="outline"
                disabled={busy}
                onClick={() => onAction("pause")}
              >
                {busyAction === "pause" ? (
                  <Spinner size="xs" />
                ) : (
                  <PauseIcon className="size-3.5" aria-hidden />
                )}
                <T>Pause</T>
              </Button>
            ) : null}
            {state === "paused" ? (
              <Button
                size="compact"
                variant="default"
                disabled={busy}
                onClick={() => onAction("resume")}
              >
                {busyAction === "resume" ? (
                  <Spinner size="xs" />
                ) : (
                  <PlayIcon className="size-3.5" aria-hidden />
                )}
                <T>Resume</T>
              </Button>
            ) : null}
            {!isIdle ? (
              <>
                <Button
                  size="compact"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onAction("capture")}
                >
                  {busyAction === "capture" ? (
                    <Spinner size="xs" />
                  ) : (
                    <CameraIcon className="size-3.5" aria-hidden />
                  )}
                  <T>Capture Preview</T>
                </Button>
                <Button
                  size="compact"
                  variant="destructive-outline"
                  disabled={busy}
                  onClick={() => onAction("stop")}
                >
                  {busyAction === "stop" ? (
                    <Spinner size="xs" />
                  ) : (
                    <SquareIcon className="size-3.5" aria-hidden />
                  )}
                  <T>Stop</T>
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {state === "waiting_approval" ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-warning/35 bg-warning-surface p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-2 text-xs text-warning-foreground">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">
                  <T>Approval required to continue</T>
                </p>
                <p className="wrap-anywhere opacity-90">
                  {pendingApproval ?? <T>A safety gate paused this session.</T>}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                size="xs"
                variant="default"
                disabled={busy}
                onClick={() => onAction("approve")}
              >
                {busyAction === "approve" ? (
                  <Spinner size="xs" />
                ) : (
                  <CheckIcon className="size-3" aria-hidden />
                )}
                <T>Approve</T>
              </Button>
              <Button
                size="xs"
                variant="destructive-outline"
                disabled={busy}
                onClick={() => onAction("deny")}
              >
                {busyAction === "deny" ? (
                  <Spinner size="xs" />
                ) : (
                  <XIcon className="size-3" aria-hidden />
                )}
                <T>Deny</T>
              </Button>
            </div>
          </div>
        ) : null}

        {status.screenshotDataUrl ? (
          <div className="overflow-hidden rounded-lg border border-border/60 bg-background/60">
            <img
              src={status.screenshotDataUrl}
              alt={gt("Live desktop capture preview")}
              className="max-h-80 w-full object-contain"
            />
          </div>
        ) : null}
      </div>

      <div className="space-y-2 px-3 py-3 sm:px-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-medium text-muted-foreground">
            <T>Action log</T>
          </h3>
          <span className="text-2xs text-muted-foreground tabular-nums">
            <T>
              <Var>{status.actionLog.length}</Var> events
            </T>
          </span>
        </div>
        {status.actionLog.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>No actions recorded in the current session.</T>
          </p>
        ) : (
          <ul className="max-h-48 space-y-1 overflow-y-auto">
            {[...status.actionLog].reverse().map((entry) => (
              <li
                key={`${entry.at}-${entry.action}-${entry.note ?? ""}`}
                className="flex flex-wrap items-center gap-2 rounded-md bg-muted/25 px-2.5 py-1.5 text-xs"
              >
                <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                  {formatTime(entry.at)}
                </span>
                <Badge variant="outline" size="sm">
                  {entry.action}
                </Badge>
                {entry.note ? (
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {entry.note}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </SettingsSection>
  );
}
