import { T, useGT } from "gt-react";

import type { FridayOmoModel } from "../../../lib/fridayApi";
import { cn } from "../../../lib/utils";
import {
  formatModelName,
  PAD_GRID_ORDER,
  type BuiltinLaneId,
  type ResolvedLane,
} from "./modelRouting.logic";

export function ModelPadGrid({
  lanes,
  laneLabels,
  activeLane,
  models,
  disabled,
  onSelect,
}: {
  readonly lanes: Readonly<Record<BuiltinLaneId, ResolvedLane>>;
  readonly laneLabels: Readonly<Record<BuiltinLaneId, string>>;
  readonly activeLane: BuiltinLaneId;
  readonly models: readonly FridayOmoModel[];
  readonly disabled: boolean;
  readonly onSelect: (laneId: BuiltinLaneId) => void;
}) {
  const gt = useGT();

  return (
    <div className="space-y-3 px-3 py-3 sm:px-4">
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-foreground">
          <T>Model pad</T>
        </h3>
        <p className="text-xs text-muted-foreground">
          <T>Choose which lane sits on each square of the 2x2 pad.</T>
        </p>
      </div>

      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-stretch gap-x-2.5 gap-y-1.5">
        <div className="grid grid-rows-2 items-center text-2xs font-medium text-muted-foreground">
          <span className="pr-1 text-right">
            <T>Heavy</T>
          </span>
          <span className="pr-1 text-right">
            <T>Normal</T>
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label={gt("Model pad")}
          className="grid grid-cols-2 gap-2 rounded-xl border border-border/60 bg-muted/25 p-2"
        >
          {PAD_GRID_ORDER.map((laneId) => {
            const lane = lanes[laneId];
            const selected = laneId === activeLane;
            const modelTitle = formatModelName(lane.model, models);
            return (
              <button
                key={laneId}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => onSelect(laneId)}
                className={cn(
                  "flex min-h-20 flex-col justify-between rounded-lg border px-3 py-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-64",
                  selected
                    ? "border-foreground/30 bg-accent/80 text-foreground shadow-xs/5"
                    : "border-border/50 bg-background/70 text-foreground hover:bg-accent/40",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">{laneLabels[laneId]}</span>
                  {selected ? (
                    <span className="size-2 shrink-0 rounded-full bg-foreground" aria-hidden />
                  ) : null}
                </div>
                <div className="space-y-0.5 pt-2">
                  <div className="truncate text-xs text-foreground">{modelTitle}</div>
                  <div className="truncate font-mono text-2xs text-muted-foreground">
                    {lane.effort}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div aria-hidden />
        <div className="grid grid-cols-2 px-2 text-center text-2xs font-medium text-muted-foreground">
          <span>
            <T>Daily</T>
          </span>
          <span>
            <T>Obsessive</T>
          </span>
        </div>
      </div>
    </div>
  );
}
