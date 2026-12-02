import { T, useGT } from "gt-react";

import type { FridayThinkingLevel } from "../../../lib/fridayApi";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { SettingsRow } from "../settingsLayout";

const THINKING_LEVELS: readonly FridayThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const NONE_VALUE = "__none__";

export function ModelDefaultsRows({
  defaultModel,
  thinkingLevel,
  modelOptions,
  onDefaultModelChange,
  onThinkingLevelChange,
}: {
  readonly defaultModel: string | null;
  readonly thinkingLevel: FridayThinkingLevel | null;
  readonly modelOptions: readonly string[];
  readonly onDefaultModelChange: (model: string | null) => void;
  readonly onThinkingLevelChange: (level: FridayThinkingLevel | null) => void;
}) {
  const gt = useGT();
  const defaultChoices =
    defaultModel && !modelOptions.includes(defaultModel)
      ? [defaultModel, ...modelOptions]
      : modelOptions;

  return (
    <>
      <SettingsRow
        title={gt("Default model")}
        description={gt("Used when a category or agent has no explicit override.")}
        control={
          <Select
            value={defaultModel ?? NONE_VALUE}
            onValueChange={(value) =>
              onDefaultModelChange(!value || value === NONE_VALUE ? null : value)
            }
          >
            <SelectTrigger
              size="compact"
              className="w-full sm:w-64"
              aria-label={gt("Default model")}
            >
              <SelectValue>{defaultModel ?? gt("Engine default")}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={NONE_VALUE}>
                <T>Engine default</T>
              </SelectItem>
              {defaultChoices.map((option) => (
                <SelectItem key={option} value={option}>
                  <span className="font-mono text-xs">{option}</span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

      <SettingsRow
        title={gt("Thinking level")}
        description={gt("Default reasoning effort for models that support extended thinking.")}
        control={
          <Select
            value={thinkingLevel ?? NONE_VALUE}
            onValueChange={(value) =>
              onThinkingLevelChange(
                !value || value === NONE_VALUE ? null : (value as FridayThinkingLevel),
              )
            }
          >
            <SelectTrigger
              size="compact"
              className="w-full sm:w-44"
              aria-label={gt("Thinking level")}
            >
              <SelectValue>{thinkingLevel ?? gt("Default")}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={NONE_VALUE}>
                <T>Default</T>
              </SelectItem>
              {THINKING_LEVELS.map((level) => (
                <SelectItem key={level} value={level}>
                  {level}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
    </>
  );
}
