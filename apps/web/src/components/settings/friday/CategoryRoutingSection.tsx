import { T, useGT, Var } from "gt-react";
import { PlusIcon, RouteIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { FoldedSettingsSection } from "../FoldedSettingsSection";
import { SettingsRow } from "../settingsLayout";

export type AssignmentValue = string | Readonly<Record<string, unknown>> | null;

const CORE_CATEGORIES = [
  "deep-low",
  "deep-high",
  "ultrabrain",
  "quick",
  "visual-engineering",
  "writing",
  "architect",
  "artistry",
  "unspecified-low",
  "unspecified-high",
] as const;

const INHERIT_VALUE = "__inherit__";

function readAssignedModel(value: AssignmentValue | undefined): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    if (typeof value["model"] === "string") return value["model"];
    const models = value["models"];
    if (Array.isArray(models) && models.length > 0) {
      const first = models[0];
      if (typeof first === "string") return first;
      if (
        first &&
        typeof first === "object" &&
        "model" in first &&
        typeof first.model === "string"
      ) {
        return first.model;
      }
    }
  }
  return "";
}

export function writeAssignedModel(
  existing: AssignmentValue | undefined,
  nextModel: string,
): AssignmentValue {
  if (!nextModel) return null;
  if (existing && typeof existing === "object") {
    const next: Record<string, unknown> = { ...existing, model: nextModel };
    delete next["models"];
    return next;
  }
  return nextModel;
}

export function CategoryRoutingSection({
  modelOptions,
  categories,
  agents,
  disabled = false,
  onCategoryChange,
  onAgentChange,
  onAgentRemove,
}: {
  readonly modelOptions: readonly string[];
  readonly categories: Readonly<Record<string, AssignmentValue>>;
  readonly agents: Readonly<Record<string, AssignmentValue>>;
  readonly disabled?: boolean;
  readonly onCategoryChange: (category: string, model: string) => void;
  readonly onAgentChange: (agent: string, model: string) => void;
  readonly onAgentRemove: (agent: string) => void;
}) {
  const gt = useGT();
  const [newAgent, setNewAgent] = useState("");
  const [newAgentModel, setNewAgentModel] = useState("");

  const categoryKeys = Array.from(new Set([...CORE_CATEGORIES, ...Object.keys(categories)]));
  const agentKeys = Object.keys(agents).sort((a, b) => a.localeCompare(b));

  const optionsFor = (current: string) =>
    current && !modelOptions.includes(current) ? [current, ...modelOptions] : modelOptions;

  const addAgentOverride = () => {
    const trimmed = newAgent.trim();
    if (!trimmed) return;
    onAgentChange(trimmed, newAgentModel);
    setNewAgent("");
    setNewAgentModel("");
  };

  return (
    <div className="space-y-2">
      <div className="space-y-1 px-3 sm:px-4">
        <h2 className="flex min-h-7 items-center gap-2 text-base font-normal text-muted-foreground">
          <RouteIcon className="size-4 text-muted-foreground" aria-hidden />
          <T>Specialized routing</T>
        </h2>
        <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
          <T>
            Customize which models handle visual, deep, research, and other specialist work. Most
            users can leave this automatic.
          </T>
        </p>
      </div>

      <FoldedSettingsSection
        id="specialized-routing"
        title={gt("Category & agent routing")}
        summary={gt("{categories} categories · {agents} agent overrides", {
          categories: categoryKeys.filter((k) => readAssignedModel(categories[k]).length > 0)
            .length,
          agents: agentKeys.length,
        })}
      >
        <div className="divide-y divide-border/50">
          {categoryKeys.map((category) => {
            const current = readAssignedModel(categories[category]);
            const choices = optionsFor(current);
            return (
              <SettingsRow
                key={category}
                title={<span className="font-mono text-xs">{category}</span>}
                control={
                  <Select
                    value={current || INHERIT_VALUE}
                    disabled={disabled}
                    onValueChange={(value) => {
                      onCategoryChange(category, !value || value === INHERIT_VALUE ? "" : value);
                    }}
                  >
                    <SelectTrigger
                      size="compact"
                      className="w-full sm:w-64"
                      aria-label={gt("Model for {category}", { category })}
                    >
                      <SelectValue>{current || gt("Automatic")}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={INHERIT_VALUE}>
                        <T>Automatic</T>
                      </SelectItem>
                      {choices.map((option) => (
                        <SelectItem key={option} value={option}>
                          <span className="font-mono text-xs">{option}</span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                }
              />
            );
          })}
        </div>

        <div className="space-y-3 px-3 py-3 sm:px-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-foreground">
              <T>Agent overrides</T>
            </h3>
            <span className="text-xs text-muted-foreground tabular-nums">
              <T>
                <Var>{agentKeys.length}</Var> overrides
              </T>
            </span>
          </div>

          {agentKeys.length > 0 ? (
            <div className="divide-y divide-border/40 rounded-lg border border-border/50 bg-background/50">
              {agentKeys.map((agent) => {
                const current = readAssignedModel(agents[agent]);
                const choices = optionsFor(current);
                return (
                  <div
                    key={agent}
                    className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center"
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                      {agent}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Select
                        value={current || INHERIT_VALUE}
                        disabled={disabled}
                        onValueChange={(value) => {
                          onAgentChange(agent, !value || value === INHERIT_VALUE ? "" : value);
                        }}
                      >
                        <SelectTrigger
                          size="compact"
                          className="w-full sm:w-60"
                          aria-label={gt("Model override for {agent}", { agent })}
                        >
                          <SelectValue>{current || gt("Automatic")}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value={INHERIT_VALUE}>
                            <T>Automatic</T>
                          </SelectItem>
                          {choices.map((option) => (
                            <SelectItem key={option} value={option}>
                              <span className="font-mono text-xs">{option}</span>
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                      <Button
                        size="icon-xs"
                        variant="ghost-destructive"
                        disabled={disabled}
                        onClick={() => onAgentRemove(agent)}
                        aria-label={gt("Remove {agent} override", { agent })}
                      >
                        <Trash2Icon className="size-3.5" aria-hidden />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              size="compact"
              font="mono"
              value={newAgent}
              placeholder={gt("Agent name (e.g. explore, librarian)")}
              onChange={(event) => setNewAgent(event.target.value)}
              className="sm:flex-1"
              aria-label={gt("New agent override name")}
            />
            <Select
              value={newAgentModel || INHERIT_VALUE}
              disabled={disabled}
              onValueChange={(value) =>
                setNewAgentModel(!value || value === INHERIT_VALUE ? "" : value)
              }
            >
              <SelectTrigger
                size="compact"
                className="sm:w-60"
                aria-label={gt("New agent override model")}
              >
                <SelectValue>{newAgentModel || gt("Choose model...")}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={INHERIT_VALUE}>
                  <T>Automatic</T>
                </SelectItem>
                {modelOptions.map((option) => (
                  <SelectItem key={option} value={option}>
                    <span className="font-mono text-xs">{option}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Button
              size="compact"
              variant="outline"
              disabled={disabled || newAgent.trim().length === 0}
              onClick={addAgentOverride}
            >
              <PlusIcon className="size-3.5" aria-hidden />
              <T>Add override</T>
            </Button>
          </div>
        </div>
      </FoldedSettingsSection>

      <p className="px-3 text-xs text-muted-foreground sm:px-4">
        <T>
          Saved in your personal OmO config (<span className="font-mono">~/.omo/omo.json</span>),
          which every project uses unless it sets its own.
        </T>
      </p>
    </div>
  );
}
