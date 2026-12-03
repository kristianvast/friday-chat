import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { fridayApi } from "~/lib/fridayApi";
import { cn } from "~/lib/utils";
import {
  asyncResultError,
  errorMessage,
  FridayErrorRow,
  FridayLoadingRow,
  useFridayRead,
} from "../settings/friday/fridayShared";
import { toastManager } from "../ui/toast";
import { DotMatrixDisplay } from "./DotMatrixDisplay";
import {
  isBuiltInLaneId,
  LANE_PAD_GEOMETRY,
  laneAtNormalizedPoint,
  laneForGridCell,
  matchLaneForConcreteSelection,
  resolveLaneDisplays,
  type BuiltInLaneId,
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

/**
 * Complex runs omo with its plugin, which reads the chosen lane from `model_profile`; Casual runs
 * the bare engine, so a lane there becomes that lane's concrete model and effort.
 */
export function ModelPickerProfiles(props: {
  readonly agent: "complex" | "casual";
  readonly model: string;
  readonly effort: string | null;
  readonly options: ReadonlyArray<ModelEsque>;
  readonly onPick: (lane: ResolvedLaneDisplay) => void;
}) {
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  const [routingResult, refresh] = useFridayRead("model-picker-profiles", () =>
    fridayApi.getModelRouting(),
  );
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
    props.agent === "complex"
      ? props.model === "default"
        ? isBuiltInLaneId(routing?.activeProfile)
          ? routing.activeProfile
          : "daily-normal"
        : null
      : matchLaneForConcreteSelection({ modelSlug: props.model, effort: props.effort, lanes });

  const pick = async (lane: ResolvedLaneDisplay) => {
    if (props.agent === "casual") return props.onPick(lane);
    setSaving(true);
    try {
      await fridayApi.saveModelRouting({ activeProfile: lane.laneId });
      props.onPick(lane);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not save the lane"),
        description: errorMessage(error, gt("Save failed.")),
      });
    }
    setSaving(false);
  };

  return (
    <ModelPickerProfilesPad
      lanes={lanes}
      activeLane={activeLane}
      disabled={saving}
      onPick={(lane) => void pick(lane)}
    />
  );
}

function ModelPickerProfilesPad(props: {
  readonly lanes: Readonly<Record<BuiltInLaneId, ResolvedLaneDisplay>>;
  readonly activeLane: BuiltInLaneId | null;
  readonly disabled?: boolean;
  readonly onPick: (lane: ResolvedLaneDisplay) => void;
}) {
  const gt = useGT();
  const padRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const laneNames: Readonly<
    Record<
      BuiltInLaneId,
      { readonly title: string; readonly display: string; readonly description: string }
    >
  > = {
    "daily-normal": {
      title: gt("Daily · Normal"),
      display: "Daily Normal",
      description: gt("Gets any task done without fuss."),
    },
    "daily-heavy": {
      title: gt("Daily · Heavy"),
      display: "Daily Heavy",
      description: gt("Gets any task done, after thinking it over from more sides."),
    },
    "geeky-normal": {
      title: gt("Obsessive · Normal"),
      display: "Obsessive",
      description: gt("Obsessive focus on one hard task."),
    },
    "geeky-heavy": {
      title: gt("Obsessive · Heavy"),
      display: "Obsessive Heavy",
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

  const pick = (laneId: BuiltInLaneId) => {
    if (props.disabled) return;
    props.onPick(props.lanes[laneId]);
  };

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
    <div data-model-picker-profiles className="flex w-screen max-w-128 flex-col gap-4 p-3">
      <DotMatrixDisplay
        model={lane.shortName}
        effort={effortLabel(lane.variant)}
        lane={laneNames[shown].display}
      />
      <div className="flex gap-4 max-sm:flex-col">
        <div className="flex shrink-0 flex-col gap-1.5">
          <div className="flex justify-between pr-0.5 pl-7 text-xs">
            <span
              className={cn(
                LANE_PAD_GEOMETRY[shown].col === 0 ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {gt("Daily")}
            </span>
            <span
              className={cn(
                LANE_PAD_GEOMETRY[shown].col === 1 ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {gt("Obsessive")}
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
                {gt("Heavy")}
              </span>
              <span
                className={cn(
                  "rotate-180 [writing-mode:vertical-rl]",
                  LANE_PAD_GEOMETRY[shown].row === 1 ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {gt("Normal")}
              </span>
            </div>
            <div
              ref={padRef}
              role="radiogroup"
              aria-label={gt("Lanes")}
              tabIndex={0}
              onKeyDown={onKeyDown}
              onPointerDown={(event) => {
                if (props.disabled) return;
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
                if (target !== settled) pick(target);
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
          </div>
        </div>
      </div>
    </div>
  );
}
