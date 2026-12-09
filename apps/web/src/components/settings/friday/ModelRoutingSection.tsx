import { resolveLaneDisplayName, resolvePadAxisLabels } from "@t3tools/shared/fridayModelLanes";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  PencilIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import type {
  FridayModelPad,
  FridayModelRouting,
  FridayThinkingLevel,
  ModelPadAxisId,
} from "../../../lib/fridayApi";
import { cn } from "../../../lib/utils";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { SettingsSection } from "../settingsLayout";
import { ModelPadGrid } from "./ModelPadGrid";
import {
  BUILTIN_LANES,
  DEFAULT_LANE_ID,
  formatModelName,
  modelSlug,
  resolveLane,
  THINKING_LEVELS,
  type BuiltinLaneId,
  type ResolvedLane,
} from "./modelRouting.logic";
import { StartupModelRows } from "./StartupModelRows";

export function ModelRoutingSection({
  routing,
  refreshing,
  saving,
  onRefreshCatalog,
  onSelectLane,
  onSaveLane,
  onResetLanes,
  onSavePadLabels,
  onSaveStartup,
}: {
  readonly routing: FridayModelRouting;
  readonly refreshing: boolean;
  readonly saving: boolean;
  readonly onRefreshCatalog: () => void;
  readonly onSelectLane: (laneId: BuiltinLaneId) => void;
  readonly onSaveLane: (
    laneId: BuiltinLaneId,
    update: {
      readonly model: string;
      readonly effort: FridayThinkingLevel;
      readonly displayName: string | null;
      readonly preserveModels: boolean;
    },
  ) => void;
  readonly onResetLanes: () => void;
  readonly onSavePadLabels: (modelPad: FridayModelPad | null) => void;
  readonly onSaveStartup: (next: {
    readonly defaultModel: string | null;
    readonly thinkingLevel: FridayThinkingLevel | null;
  }) => void;
}) {
  const gt = useGT();
  const [editingLane, setEditingLane] = useState<BuiltinLaneId | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftModel, setDraftModel] = useState("");
  const [draftEffort, setDraftEffort] = useState<FridayThinkingLevel>("medium");

  const defaultAxisLabels: Readonly<Record<ModelPadAxisId, string>> = {
    daily: gt("Daily"),
    geeky: gt("Nerd"),
    normal: gt("Normal"),
    heavy: gt("Heavy"),
  };

  const defaultLaneLabels: Readonly<Record<BuiltinLaneId, string>> = {
    "daily-normal": gt("Daily · Normal"),
    "daily-heavy": gt("Daily · Heavy"),
    "geeky-normal": gt("Nerd · Normal"),
    "geeky-heavy": gt("Nerd · Heavy"),
  };

  const padAxisLabels = resolvePadAxisLabels(routing, defaultAxisLabels);

  const labelOptions = {
    defaultLaneLabels,
    defaultAxisLabels,
    separator: " · ",
  } as const;

  const laneLabels: Readonly<Record<BuiltinLaneId, string>> = {
    "daily-normal": resolveLaneDisplayName("daily-normal", routing, labelOptions),
    "daily-heavy": resolveLaneDisplayName("daily-heavy", routing, labelOptions),
    "geeky-normal": resolveLaneDisplayName("geeky-normal", routing, labelOptions),
    "geeky-heavy": resolveLaneDisplayName("geeky-heavy", routing, labelOptions),
  };

  const resolvedLanes: Record<BuiltinLaneId, ResolvedLane> = {
    "daily-normal": resolveLane("daily-normal", routing),
    "daily-heavy": resolveLane("daily-heavy", routing),
    "geeky-normal": resolveLane("geeky-normal", routing),
    "geeky-heavy": resolveLane("geeky-heavy", routing),
  };

  const anyCustomLane = BUILTIN_LANES.some(({ id }) => resolvedLanes[id].customized);

  const activeLane: BuiltinLaneId =
    routing.activeProfile && routing.activeProfile in resolvedLanes
      ? (routing.activeProfile as BuiltinLaneId)
      : DEFAULT_LANE_ID;
  const activeResolved = resolvedLanes[activeLane];
  const currentModelDisplay = formatModelName(
    routing.activeProfile ? activeResolved.model : (routing.defaultModel ?? activeResolved.model),
    routing.models,
  );

  const modelOptions = Array.from(new Set(routing.models.map(modelSlug))).sort((a, b) =>
    a.localeCompare(b),
  );

  const startEdit = (laneId: BuiltinLaneId) => {
    const lane = resolvedLanes[laneId];
    setEditingLane(laneId);
    setDraftName(lane.displayName);
    setDraftModel(lane.model);
    setDraftEffort(lane.effort);
  };

  const commitEdit = () => {
    if (!editingLane || !draftModel) return;
    const lane = resolvedLanes[editingLane];
    const trimmedName = draftName.trim();
    const unchangedModel = draftModel === lane.model && draftEffort === lane.effort;
    onSaveLane(editingLane, {
      model: draftModel,
      effort: draftEffort,
      displayName: trimmedName.length > 0 ? trimmedName : null,
      preserveModels: unchangedModel,
    });
    setEditingLane(null);
  };

  const editChoices =
    draftModel && !modelOptions.includes(draftModel) ? [draftModel, ...modelOptions] : modelOptions;

  return (
    <SettingsSection
      title={gt("Model routing")}
      icon={<SlidersHorizontalIcon className="size-4 text-muted-foreground" aria-hidden />}
      headerAction={
        <div className="flex items-center gap-2">
          {anyCustomLane ? (
            <Button size="xs" variant="outline" disabled={saving} onClick={onResetLanes}>
              <RotateCcwIcon className="size-3" aria-hidden />
              <T>Use Friday defaults</T>
            </Button>
          ) : null}
          <Badge variant="outline" size="sm">
            <T>
              <Var>{modelOptions.length}</Var> models
            </T>
          </Badge>
          <Button size="xs" variant="outline" disabled={refreshing} onClick={onRefreshCatalog}>
            {refreshing ? <Spinner size="xs" /> : <RefreshCwIcon className="size-3" aria-hidden />}
            <T>Refresh catalog</T>
          </Button>
        </div>
      }
    >
      {routing.modelsError ? (
        <div className="px-3 py-2 text-xs text-warning-foreground sm:px-4">
          {routing.modelsError}
        </div>
      ) : null}

      <div className="space-y-1 px-3 py-3 sm:px-4">
        <h3 className="text-sm font-medium text-foreground">
          <T>How OmO picks a model</T>
        </h3>
        <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
          <T>
            OmO currently runs <Var>{currentModelDisplay}</Var>. If it becomes unavailable, OmO
            continues through its fallback chain instead of stopping at the first model.
          </T>
        </p>
      </div>

      <div className="space-y-3 px-3 py-3 sm:px-4">
        <div className="space-y-1">
          <h3 className="text-sm font-medium text-foreground">
            <T>Model</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>
              <Var>{laneLabels[activeLane]}</Var> currently resolves to{" "}
              <span className="font-mono text-foreground">
                <Var>{activeResolved.model}</Var>
              </span>{" "}
              (<Var>{activeResolved.effort}</Var>).
            </T>
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {BUILTIN_LANES.map(({ id }) => {
            const lane = resolvedLanes[id];
            const selected = id === activeLane;
            const isEditing = editingLane === id;
            return (
              <div
                key={id}
                className={cn(
                  "flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 transition-colors",
                  selected
                    ? "border-foreground/25 bg-accent/60"
                    : "border-border/50 bg-background/50 hover:bg-accent/30",
                )}
              >
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onSelectLane(id)}
                  className="min-w-0 flex-1 text-left outline-none focus-visible:underline"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{laneLabels[id]}</span>
                    {selected ? (
                      <Badge variant="secondary" size="sm">
                        <T>Active</T>
                      </Badge>
                    ) : null}
                    {lane.customized ? (
                      <Badge variant="outline" size="sm">
                        <T>Custom</T>
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-1 truncate text-xs text-muted-foreground">
                    <span>{formatModelName(lane.model, routing.models)}</span>
                    {" · "}
                    <span className="font-mono">{lane.effort}</span>
                  </div>
                </button>
                <Button
                  size="icon-xs"
                  variant={isEditing ? "secondary" : "ghost-muted"}
                  disabled={saving}
                  onClick={() => (isEditing ? setEditingLane(null) : startEdit(id))}
                  aria-label={gt("Edit {lane}", { lane: laneLabels[id] })}
                >
                  {isEditing ? (
                    <XIcon className="size-3.5" aria-hidden />
                  ) : (
                    <PencilIcon className="size-3.5" aria-hidden />
                  )}
                </Button>
              </div>
            );
          })}
        </div>

        {editingLane ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border/60 bg-muted/25 p-3 sm:flex-row sm:items-center">
            <Input
              size="compact"
              className="sm:w-44"
              value={draftName}
              placeholder={resolveLaneDisplayName(
                editingLane,
                { modelPad: routing.modelPad ?? null },
                labelOptions,
              )}
              aria-label={gt("Profile name")}
              disabled={saving}
              onChange={(event) => setDraftName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitEdit();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setEditingLane(null);
                }
              }}
            />
            <Select value={draftModel} onValueChange={(value) => value && setDraftModel(value)}>
              <SelectTrigger size="compact" className="sm:flex-1" aria-label={gt("Lane model")}>
                <SelectValue>{draftModel}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {editChoices.map((option) => (
                  <SelectItem key={option} value={option}>
                    <span className="font-mono text-xs">{option}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Select
              value={draftEffort}
              onValueChange={(value) => value && setDraftEffort(value as FridayThinkingLevel)}
            >
              <SelectTrigger size="compact" className="sm:w-32" aria-label={gt("Lane effort")}>
                <SelectValue>{draftEffort}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {THINKING_LEVELS.map((level) => (
                  <SelectItem key={level} value={level}>
                    {level}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button size="compact" variant="default" disabled={saving} onClick={commitEdit}>
                {saving ? <Spinner size="xs" /> : <CheckIcon className="size-3.5" aria-hidden />}
                <T>Save</T>
              </Button>
              <Button
                size="compact"
                variant="ghost"
                disabled={saving}
                onClick={() => setEditingLane(null)}
              >
                <T>Cancel</T>
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <ModelPadGrid
        lanes={resolvedLanes}
        laneLabels={laneLabels}
        padAxisLabels={padAxisLabels}
        defaultAxisLabels={defaultAxisLabels}
        customPadLabels={routing.modelPad?.labels}
        activeLane={activeLane}
        models={routing.models}
        disabled={saving}
        onSelect={onSelectLane}
        onSavePadLabels={onSavePadLabels}
      />

      <StartupModelRows
        defaultModel={routing.defaultModel ?? null}
        thinkingLevel={routing.thinkingLevel ?? null}
        modelOptions={modelOptions}
        saving={saving}
        onSaveStartup={onSaveStartup}
      />
    </SettingsSection>
  );
}
