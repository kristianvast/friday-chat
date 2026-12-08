import { writeModelPadLabels } from "@t3tools/shared/fridayModelLanes";
import { T, useGT } from "gt-react";
import { CheckIcon, PencilIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useState } from "react";

import type {
  FridayModelPad,
  FridayModelPadLabels,
  FridayOmoModel,
  ModelPadAxisId,
} from "../../../lib/fridayApi";
import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import {
  formatModelName,
  PAD_GRID_ORDER,
  type BuiltinLaneId,
  type ResolvedLane,
} from "./modelRouting.logic";

export function ModelPadGrid({
  lanes,
  laneLabels,
  padAxisLabels,
  defaultAxisLabels,
  customPadLabels,
  activeLane,
  models,
  disabled,
  onSelect,
  onSavePadLabels,
}: {
  readonly lanes: Readonly<Record<BuiltinLaneId, ResolvedLane>>;
  readonly laneLabels: Readonly<Record<BuiltinLaneId, string>>;
  readonly padAxisLabels: Readonly<Record<ModelPadAxisId, string>>;
  readonly defaultAxisLabels: Readonly<Record<ModelPadAxisId, string>>;
  readonly customPadLabels: FridayModelPadLabels | undefined;
  readonly activeLane: BuiltinLaneId;
  readonly models: readonly FridayOmoModel[];
  readonly disabled: boolean;
  readonly onSelect: (laneId: BuiltinLaneId) => void;
  readonly onSavePadLabels: (modelPad: FridayModelPad | null) => void;
}) {
  const gt = useGT();
  const [editingAxes, setEditingAxes] = useState(false);
  const [draftAxes, setDraftAxes] = useState<Record<ModelPadAxisId, string>>({
    daily: "",
    geeky: "",
    normal: "",
    heavy: "",
  });

  const hasCustomAxes = Boolean(
    customPadLabels?.daily?.trim() ||
    customPadLabels?.geeky?.trim() ||
    customPadLabels?.normal?.trim() ||
    customPadLabels?.heavy?.trim(),
  );

  const openAxesEditor = () => {
    setDraftAxes({
      daily: customPadLabels?.daily ?? "",
      geeky: customPadLabels?.geeky ?? "",
      normal: customPadLabels?.normal ?? "",
      heavy: customPadLabels?.heavy ?? "",
    });
    setEditingAxes(true);
  };

  const commitAxes = () => {
    onSavePadLabels(writeModelPadLabels(draftAxes));
    setEditingAxes(false);
  };

  const axisFields: readonly { readonly id: ModelPadAxisId; readonly fieldLabel: string }[] = [
    { id: "daily", fieldLabel: gt("Left column") },
    { id: "geeky", fieldLabel: gt("Right column") },
    { id: "heavy", fieldLabel: gt("Top row") },
    { id: "normal", fieldLabel: gt("Bottom row") },
  ];

  return (
    <div className="space-y-3 px-3 py-3 sm:px-4">
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1">
          <h3 className="text-sm font-medium text-foreground">
            <T>Model pad</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Choose which lane sits on each square of the 2x2 pad.</T>
          </p>
        </div>
        <Button
          size="xs"
          variant={editingAxes ? "secondary" : "ghost-muted"}
          disabled={disabled}
          onClick={() => (editingAxes ? setEditingAxes(false) : openAxesEditor())}
          aria-label={gt("Rename pad axes")}
        >
          {editingAxes ? (
            <XIcon className="size-3.5" aria-hidden />
          ) : (
            <PencilIcon className="size-3.5" aria-hidden />
          )}
          <T>Axes</T>
        </Button>
      </div>

      {editingAxes ? (
        <div className="space-y-2.5 rounded-lg border border-border/60 bg-muted/25 p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {axisFields.map(({ id, fieldLabel }) => (
              <label key={id} className="space-y-1">
                <span className="block text-2xs font-medium text-muted-foreground">
                  {fieldLabel}
                </span>
                <Input
                  size="compact"
                  value={draftAxes[id]}
                  placeholder={defaultAxisLabels[id]}
                  aria-label={fieldLabel}
                  disabled={disabled}
                  onChange={(event) =>
                    setDraftAxes((prev) => ({ ...prev, [id]: event.target.value }))
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitAxes();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setEditingAxes(false);
                    }
                  }}
                />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-2xs text-muted-foreground">
              <T>Leave blank to use the default label.</T>
            </span>
            <div className="flex items-center gap-1.5">
              {hasCustomAxes ? (
                <Button
                  size="compact"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => {
                    onSavePadLabels(null);
                    setEditingAxes(false);
                  }}
                >
                  <RotateCcwIcon className="size-3.5" aria-hidden />
                  <T>Reset</T>
                </Button>
              ) : null}
              <Button size="compact" variant="default" disabled={disabled} onClick={commitAxes}>
                {disabled ? <Spinner size="xs" /> : <CheckIcon className="size-3.5" aria-hidden />}
                <T>Save</T>
              </Button>
              <Button
                size="compact"
                variant="ghost"
                disabled={disabled}
                onClick={() => setEditingAxes(false)}
              >
                <T>Cancel</T>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-stretch gap-x-2.5 gap-y-1.5">
        <div className="grid grid-rows-2 items-center text-2xs font-medium text-muted-foreground">
          <span className="pr-1 text-right">{padAxisLabels.heavy}</span>
          <span className="pr-1 text-right">{padAxisLabels.normal}</span>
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
                  <span className="truncate text-xs font-medium">{laneLabels[laneId]}</span>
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
          <span>{padAxisLabels.daily}</span>
          <span>{padAxisLabels.geeky}</span>
        </div>
      </div>
    </div>
  );
}
