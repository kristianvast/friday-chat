import { T, useGT } from "gt-react";
import { RotateCcwIcon } from "lucide-react";

import type { FridayThinkingLevel } from "../../../lib/fridayApi";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { SettingsRow } from "../settingsLayout";
import { THINKING_LEVELS } from "./modelRouting.logic";

const NONE_VALUE = "__none__";

export function StartupModelRows({
  defaultModel,
  thinkingLevel,
  modelOptions,
  saving,
  onSaveStartup,
}: {
  readonly defaultModel: string | null;
  readonly thinkingLevel: FridayThinkingLevel | null;
  readonly modelOptions: readonly string[];
  readonly saving: boolean;
  readonly onSaveStartup: (next: {
    readonly defaultModel: string | null;
    readonly thinkingLevel: FridayThinkingLevel | null;
  }) => void;
}) {
  const gt = useGT();
  const choices =
    defaultModel && !modelOptions.includes(defaultModel)
      ? [defaultModel, ...modelOptions]
      : modelOptions;
  const terminalSummary = defaultModel
    ? `${defaultModel}${thinkingLevel ? ` (${thinkingLevel})` : ""}`
    : null;

  return (
    <>
      <SettingsRow
        title={gt("Startup model")}
        description={gt("Default model and effort a new thread picks on every startup.")}
        control={
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
            <Select
              value={defaultModel ?? NONE_VALUE}
              disabled={saving}
              onValueChange={(value) =>
                onSaveStartup({
                  defaultModel: !value || value === NONE_VALUE ? null : value,
                  thinkingLevel,
                })
              }
            >
              <SelectTrigger
                size="compact"
                className="w-full sm:w-64"
                aria-label={gt("Startup model")}
              >
                <SelectValue>{defaultModel ?? gt("Use active lane")}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={NONE_VALUE}>
                  <T>Use active lane</T>
                </SelectItem>
                {choices.map((option) => (
                  <SelectItem key={option} value={option}>
                    <span className="font-mono text-xs">{option}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>

            <Select
              value={thinkingLevel ?? NONE_VALUE}
              disabled={saving}
              onValueChange={(value) =>
                onSaveStartup({
                  defaultModel,
                  thinkingLevel:
                    !value || value === NONE_VALUE ? null : (value as FridayThinkingLevel),
                })
              }
            >
              <SelectTrigger
                size="compact"
                className="w-full sm:w-32"
                aria-label={gt("Startup effort")}
              >
                <SelectValue>{thinkingLevel ?? gt("Default effort")}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={NONE_VALUE}>
                  <T>Default effort</T>
                </SelectItem>
                {THINKING_LEVELS.map((level) => (
                  <SelectItem key={level} value={level}>
                    {level}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>

            {defaultModel || thinkingLevel ? (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={saving}
                onClick={() => onSaveStartup({ defaultModel: null, thinkingLevel: null })}
                aria-label={gt("Reset startup model")}
              >
                <RotateCcwIcon className="size-3.5" aria-hidden />
              </Button>
            ) : null}
          </div>
        }
      />

      <SettingsRow
        title={gt("Terminal defaults")}
        description={
          <span className="space-y-0.5">
            <span className="block font-medium text-foreground/80">
              <T>Saved terminal defaults</T>
            </span>
            <span className="block">
              <T>omo in a terminal starts on the same startup model.</T>
            </span>
            <span className="block font-mono text-2xs text-muted-foreground/80">
              ~/.omo/agent/settings.json
            </span>
          </span>
        }
        control={
          <span className="font-mono text-xs text-muted-foreground">
            {terminalSummary ?? <T>Not set</T>}
          </span>
        }
      />
    </>
  );
}
