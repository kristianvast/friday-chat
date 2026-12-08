import { useAtomMount, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { ProviderInstanceId } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { fridayApi, type FridayModelRouting } from "~/lib/fridayApi";
import { cn } from "~/lib/utils";
import {
  asyncResultError,
  errorMessage,
  FridayErrorRow,
  FridayLoadingRow,
  FridayReadError,
} from "../settings/friday/fridayShared";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { DotMatrixDisplay } from "./DotMatrixDisplay";
import {
  BUILT_IN_LANE_IDS,
  isBuiltInLaneId,
  LANE_PAD_GEOMETRY,
  laneAtNormalizedPoint,
  laneForGridCell,
  matchLaneForConcreteSelection,
  resolveLaneDisplayName,
  resolveLaneDisplays,
  resolvePadAxisLabels,
  type BuiltInLaneId,
  type ModelPadAxisId,
  type ResolvedLaneDisplay,
} from "./modelPickerLanes";
import type { ModelEsque } from "./providerIconUtils";

const EFFORT_LABELS: Readonly<Record<string, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

const effortLabel = (variant: string) => EFFORT_LABELS[variant] ?? variant;

// Shared by every open, so reopening shows the last lanes at once while they are re-read.
const routingAtom = Atom.make(
  Effect.tryPromise({
    try: () => fridayApi.getModelRouting(),
    catch: (cause) => new FridayReadError({ detail: errorMessage(cause, "") }),
  }),
).pipe(Atom.keepAlive);
const noLanesAtom = Atom.make(null);

/** Reading the lanes starts omo (about a second), so the composer loads them before the pad opens. */
export function usePreloadedLanes(enabled: boolean) {
  useAtomMount(enabled ? routingAtom : noLanesAtom);
}

/**
 * A lane pick sets this thread's concrete model and effort, so it applies at once and only here.
 * New threads start on Daily Normal, or on the picked lane while "Keep for new threads" is on.
 * A Complex thread on omo's Default shows the lane omo's `model_profile` names.
 */
export function ModelPickerProfiles(props: {
  readonly agent: "complex" | "casual";
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly effort: string | null;
  readonly options: ReadonlyArray<ModelEsque>;
  readonly onPick: (lane: ResolvedLaneDisplay) => void;
}) {
  const gt = useGT();
  const keep = useClientSettings((settings) => settings.keepModelProfile);
  const routingResult = useAtomValue(routingAtom);
  const refresh = useAtomRefresh(routingAtom);
  const refreshIfLoaded = useEffectEvent(() => {
    if (AsyncResult.isSuccess(routingResult)) refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-reads lanes edited in Settings on each open after the first; the cached lanes show meanwhile
  useEffect(() => {
    refreshIfLoaded();
  }, []);
  const routing = AsyncResult.isSuccess(routingResult) ? routingResult.value : null;
  const lanes = resolveLaneDisplays(routing, props.options);
  if (!lanes) {
    const error = asyncResultError(routingResult, gt("Could not load the lanes."));
    return (
      <div className="w-screen max-w-128">
        {error ? (
          <FridayErrorRow message={error} onRetry={refresh} />
        ) : (
          <FridayLoadingRow label={gt("Loading lanes...")} />
        )}
      </div>
    );
  }
  const activeLane =
    props.agent === "complex" && props.model === "default"
      ? isBuiltInLaneId(routing?.activeProfile)
        ? routing.activeProfile
        : "daily-normal"
      : matchLaneForConcreteSelection({ modelSlug: props.model, effort: props.effort, lanes });

  const startNewThreadsOn = (lane: ResolvedLaneDisplay) =>
    useComposerDraftStore
      .getState()
      .setStickyModelSelection(
        createModelSelection(props.instanceId, lane.slug, [
          { id: "thinking", value: lane.variant },
        ]),
      );

  return (
    <ModelPickerProfilesPad
      routing={routing}
      lanes={lanes}
      activeLane={activeLane}
      keep={keep}
      onKeepChange={(next) => {
        void updateClientSettings({ keepModelProfile: next });
        startNewThreadsOn(lanes[next ? (activeLane ?? "daily-normal") : "daily-normal"]);
      }}
      onPick={(lane) => {
        props.onPick(lane);
        startNewThreadsOn(keep ? lane : lanes["daily-normal"]);
      }}
    />
  );
}

function ModelPickerProfilesPad(props: {
  readonly routing: FridayModelRouting | null;
  readonly lanes: Readonly<Record<BuiltInLaneId, ResolvedLaneDisplay>>;
  readonly activeLane: BuiltInLaneId | null;
  readonly keep: boolean;
  readonly onKeepChange: (keep: boolean) => void;
  readonly onPick: (lane: ResolvedLaneDisplay) => void;
}) {
  const gt = useGT();
  const padRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const defaultAxisLabels: Readonly<Record<ModelPadAxisId, string>> = {
    daily: gt("Daily"),
    geeky: gt("Obsessive"),
    normal: gt("Normal"),
    heavy: gt("Heavy"),
  };
  const padAxisLabels = resolvePadAxisLabels(props.routing, defaultAxisLabels);
  const defaultTitles: Readonly<Record<BuiltInLaneId, string>> = {
    "daily-normal": gt("Daily · Normal"),
    "daily-heavy": gt("Daily · Heavy"),
    "geeky-normal": gt("Obsessive · Normal"),
    "geeky-heavy": gt("Obsessive · Heavy"),
  };
  const defaultDisplays: Readonly<Record<BuiltInLaneId, string>> = {
    "daily-normal": "Daily Normal",
    "daily-heavy": "Daily Heavy",
    "geeky-normal": "Obsessive",
    "geeky-heavy": "Obsessive Heavy",
  };
  const laneNames: Readonly<
    Record<
      BuiltInLaneId,
      { readonly title: string; readonly display: string; readonly description: string }
    >
  > = {
    "daily-normal": {
      title: resolveLaneDisplayName("daily-normal", props.routing, {
        defaultLaneLabels: defaultTitles,
        defaultAxisLabels,
        separator: " · ",
      }),
      display: resolveLaneDisplayName("daily-normal", props.routing, {
        defaultLaneLabels: defaultDisplays,
        defaultAxisLabels,
      }),
      description: gt("Gets any task done without fuss."),
    },
    "daily-heavy": {
      title: resolveLaneDisplayName("daily-heavy", props.routing, {
        defaultLaneLabels: defaultTitles,
        defaultAxisLabels,
        separator: " · ",
      }),
      display: resolveLaneDisplayName("daily-heavy", props.routing, {
        defaultLaneLabels: defaultDisplays,
        defaultAxisLabels,
      }),
      description: gt("Gets any task done, after thinking it over from more sides."),
    },
    "geeky-normal": {
      title: resolveLaneDisplayName("geeky-normal", props.routing, {
        defaultLaneLabels: defaultTitles,
        defaultAxisLabels,
        separator: " · ",
      }),
      display: resolveLaneDisplayName("geeky-normal", props.routing, {
        defaultLaneLabels: defaultDisplays,
        defaultAxisLabels,
      }),
      description: gt("Obsessive focus on one hard task."),
    },
    "geeky-heavy": {
      title: resolveLaneDisplayName("geeky-heavy", props.routing, {
        defaultLaneLabels: defaultTitles,
        defaultAxisLabels,
        separator: " · ",
      }),
      display: resolveLaneDisplayName("geeky-heavy", props.routing, {
        defaultLaneLabels: defaultDisplays,
        defaultAxisLabels,
      }),
      description: gt("Obsessive focus on one hard task, checked from every side."),
    },
  };

  const settled = props.activeLane ?? "daily-normal";
  const shown = drag ? laneAtNormalizedPoint(drag.x, drag.y) : settled;
  const lane = props.lanes[shown];
  const dot = drag ?? { x: LANE_PAD_GEOMETRY[settled].restX, y: LANE_PAD_GEOMETRY[settled].restY };

  const pointAt = (event: PointerEvent<HTMLDivElement>) => {
    const rect = padRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const clamp = (value: number) => Math.min(96, Math.max(4, value));
    return {
      x: clamp(((event.clientX - rect.left) / rect.width) * 100),
      y: clamp(((event.clientY - rect.top) / rect.height) * 100),
    };
  };

  const pick = (laneId: BuiltInLaneId) => props.onPick(props.lanes[laneId]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { col, row } = LANE_PAD_GEOMETRY[settled];
    const next =
      event.key === "ArrowLeft"
        ? laneForGridCell(0, row)
        : event.key === "ArrowRight"
          ? laneForGridCell(1, row)
          : event.key === "ArrowUp"
            ? laneForGridCell(col, 0)
            : event.key === "ArrowDown"
              ? laneForGridCell(col, 1)
              : null;
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    if (next !== settled) pick(next);
  };

  return (
    <div data-model-picker-profiles className="flex w-screen max-w-128 flex-col gap-3 p-3">
      <DotMatrixDisplay
        model={lane.shortName}
        effort={effortLabel(lane.variant)}
        lane={laneNames[shown].display}
      />
      <div
        role="group"
        aria-label={gt("Switch profile")}
        data-model-picker-profile-names
        className="flex flex-wrap items-center gap-1"
      >
        {BUILT_IN_LANE_IDS.map((id) => {
          const isCurrent = props.activeLane === id;
          return (
            <Button
              key={id}
              type="button"
              size="xs"
              variant={isCurrent ? "secondary" : "ghost"}
              aria-pressed={isCurrent}
              data-model-picker-profile-option={id}
              onClick={() => pick(id)}
            >
              {laneNames[id].display}
            </Button>
          );
        })}
      </div>
      <div className="flex gap-4 max-sm:flex-col">
        <div className="flex shrink-0 flex-col gap-1.5">
          <div className="flex justify-between pr-0.5 pl-7 text-xs">
            <span
              className={
                LANE_PAD_GEOMETRY[shown].col === 0 ? "text-foreground" : "text-muted-foreground"
              }
            >
              {padAxisLabels.daily}
            </span>
            <span
              className={
                LANE_PAD_GEOMETRY[shown].col === 1 ? "text-foreground" : "text-muted-foreground"
              }
            >
              {padAxisLabels.geeky}
            </span>
          </div>
          <div className="flex gap-1.5">
            <div className="flex w-5 flex-col justify-between py-1 text-xs">
              <span
                className={cn(
                  "rotate-180 [writing-mode:vertical-rl]",
                  LANE_PAD_GEOMETRY[shown].row === 0 ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {padAxisLabels.heavy}
              </span>
              <span
                className={cn(
                  "rotate-180 [writing-mode:vertical-rl]",
                  LANE_PAD_GEOMETRY[shown].row === 1 ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {padAxisLabels.normal}
              </span>
            </div>
            <div
              ref={padRef}
              role="radiogroup"
              aria-label={gt("Lanes")}
              tabIndex={0}
              onKeyDown={onKeyDown}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setDrag(pointAt(event));
              }}
              onPointerMove={(event) => {
                if (drag) setDrag(pointAt(event));
              }}
              onPointerUp={(event) => {
                const point = pointAt(event) ?? drag;
                setDrag(null);
                if (!point) return;
                const target = laneAtNormalizedPoint(point.x, point.y);
                if (target !== props.activeLane) pick(target);
              }}
              onPointerCancel={() => setDrag(null)}
              className="relative grid size-46 touch-none grid-cols-2 grid-rows-2 overflow-hidden rounded-xl border border-border/80 bg-muted/30 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {(["daily-heavy", "geeky-heavy", "daily-normal", "geeky-normal"] as const).map(
                (id) => {
                  const { col, row } = LANE_PAD_GEOMETRY[id];
                  return (
                    <div
                      key={id}
                      role="radio"
                      aria-checked={id === settled}
                      aria-label={`${laneNames[id].title}: ${props.lanes[id].shortName}`}
                      className={cn(
                        "flex p-2 text-xs transition-colors",
                        col === 0 ? "border-r border-border/60" : "justify-end text-right",
                        row === 0 ? "items-start border-b border-border/60" : "items-end",
                        id === shown ? "bg-primary/25 text-foreground" : "text-muted-foreground",
                      )}
                    >
                      <span className="max-w-18 leading-snug">{props.lanes[id].shortName}</span>
                    </div>
                  );
                },
              )}
              <svg
                aria-hidden
                className="pointer-events-none absolute inset-0 size-full text-primary/70"
              >
                <line
                  x1="50%"
                  y1="50%"
                  x2={`${dot.x}%`}
                  y2={`${dot.y}%`}
                  stroke="currentColor"
                  strokeWidth="1"
                />
              </svg>
              <span
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-1/2 size-8 -translate-1/2 rounded-full border border-border bg-background/40"
              />
              <span
                aria-hidden
                style={{ left: `${dot.x}%`, top: `${dot.y}%` }}
                className={cn(
                  "pointer-events-none absolute flex size-7 -translate-1/2 items-center justify-center rounded-full bg-white shadow-lg",
                  !drag && "transition-[left,top] duration-200 ease-out",
                )}
              >
                <span className="size-2 rounded-full bg-primary" />
              </span>
            </div>
          </div>
          <p className="pt-1 pl-7 text-xs text-muted-foreground">
            {gt("Pull the dot toward a lane")}
          </p>
        </div>
        <div className="flex min-w-0 flex-1 flex-col rounded-xl border border-border/80 p-4">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium text-foreground">{laneNames[shown].title}</span>
            {shown === settled && props.activeLane ? (
              <span className="text-2xs tracking-wider text-muted-foreground uppercase">
                {gt("Current")}
              </span>
            ) : null}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            {laneNames[shown].description}
          </p>
          <div className="mt-auto border-t border-border/60 pt-3">
            <div className="text-xs text-muted-foreground">{gt("Resolved")}</div>
            <div className="mt-1 text-right text-sm text-foreground">
              {lane.shortName} · {effortLabel(lane.variant).toLowerCase()}
            </div>
            <label className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              {gt("Keep for new threads")}
              <Switch size="sm" checked={props.keep} onCheckedChange={props.onKeepChange} />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
