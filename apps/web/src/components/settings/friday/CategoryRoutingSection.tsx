import { T, useGT, Var } from "gt-react";
import { PlusIcon, RouteIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { SettingsRow, SettingsSection } from "../settingsLayout";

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
  if (value && typeof value === "object" && typeof value["model"] === "string") {
    return value["model"];
  }
  return "";
}

export function writeAssignedModel(
  existing: AssignmentValue | undefined,
  nextModel: string,
): AssignmentValue {
  if (!nextModel) return null;
  if (existing && typeof existing === "object") {
    return { ...existing, model: nextModel };
  }
  return nextModel;
}

export function CategoryRoutingSection({
  modelOptions,
  categories,
  agents,
  onCategoryChange,
  onAgentChange,
  onAgentRemove,
}: {
  readonly modelOptions: readonly string[];
  readonly categories: Readonly<Record<string, AssignmentValue>>;
  readonly agents: Readonly<Record<string, AssignmentValue>>;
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
    <SettingsSection
      title={gt("Category & Agent Routing")}
      icon={<RouteIcon className="size-4 text-muted-foreground" aria-hidden />}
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
                  onValueChange={(value) => {
                    onCategoryChange(category, !value || value === INHERIT_VALUE ? "" : value);
                  }}
                >
                  <SelectTrigger
                    size="compact"
                    className="w-full sm:w-64"
                    aria-label={gt("Model for {category}", { category })}
                  >
                    <SelectValue>{current || gt("Inherit default")}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={INHERIT_VALUE}>
                      <T>Inherit default</T>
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
            <T>Agent Overrides</T>
          </h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            <T>
              <Var>{agentKeys.length}</Var> overrides
            </T>
          </span>
        </div>

        {agentKeys.length > 0 ? (
          <div className="space-y-2">
            {agentKeys.map((agent) => {
              const current = readAssignedModel(agents[agent]);
              const choices = optionsFor(current);
              return (
                <div
                  key={agent}
                  className="flex flex-col gap-2 rounded-lg border border-border/50 bg-background/50 p-2 sm:flex-row sm:items-center"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                    {agent}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Select
                      value={current || INHERIT_VALUE}
                      onValueChange={(value) => {
                        onAgentChange(agent, !value || value === INHERIT_VALUE ? "" : value);
                      }}
                    >
                      <SelectTrigger
                        size="compact"
                        className="w-full sm:w-60"
                        aria-label={gt("Model override for {agent}", { agent })}
                      >
                        <SelectValue>{current || gt("Inherit default")}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        <SelectItem value={INHERIT_VALUE}>
                          <T>Inherit default</T>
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
                <T>Inherit default</T>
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
            disabled={newAgent.trim().length === 0}
            onClick={addAgentOverride}
          >
            <PlusIcon className="size-3.5" aria-hidden />
            <T>Add override</T>
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}
