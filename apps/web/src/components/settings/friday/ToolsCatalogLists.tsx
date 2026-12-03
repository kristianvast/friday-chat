import { T, useGT } from "gt-react";
import { use, useState } from "react";

import { type FridaySkillEntry } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Switch } from "../../ui/switch";
import { toastManager } from "../../ui/toast";
import { SettingsRow } from "../settingsLayout";
import { errorMessage, FridayEmptyRow } from "./fridayShared";
import { FridayToolsApiContext } from "./fridayToolsApiContext";

function sourceBadgeVariant(source: string) {
  if (source === "bundled" || source === "omo") return "success" as const;
  if (source === "project") return "info" as const;
  if (source === "plugin") return "warning" as const;
  return "secondary" as const;
}

export function SkillsListTab({
  skills,
  filtered,
  onChanged,
}: {
  readonly skills: readonly FridaySkillEntry[];
  readonly filtered: boolean;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const api = use(FridayToolsApiContext);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const toggleSkill = async (skill: FridaySkillEntry, enabled: boolean) => {
    if (skill.source === "plugin") return;
    const rowKey = `${skill.source}:${skill.path}`;
    setBusyKey(rowKey);
    try {
      await api.toggleSkill({
        name: skill.name,
        source: skill.source,
        ...(skill.source === "bundled" ? {} : { path: skill.path }),
        enabled,
      });
      toastManager.add({
        type: "success",
        title: enabled
          ? gt("Skill {name} enabled.", { name: skill.name })
          : gt("Skill {name} disabled.", { name: skill.name }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not update {name}", { name: skill.name }),
        description: errorMessage(error, gt("Could not save skill setting.")),
      });
    }
    setBusyKey(null);
  };

  if (skills.length === 0) {
    return (
      <FridayEmptyRow
        title={filtered ? gt("No skills match your search") : gt("No skills discovered")}
        description={gt(
          "Skills are loaded from OmO bundled skills, user ~/.agents/skills, project folders, and plugins.",
        )}
      />
    );
  }
  return (
    <>
      {skills.map((skill) => {
        const rowKey = `${skill.source}:${skill.path}`;
        const busy = busyKey === rowKey;
        return (
          <SettingsRow
            key={rowKey}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span>{skill.name}</span>
                <Badge variant={sourceBadgeVariant(skill.source)} size="sm">
                  {skill.source}
                </Badge>
                {!skill.toggleable ? (
                  <Badge variant="outline" size="sm">
                    <T>Read-only</T>
                  </Badge>
                ) : null}
              </span>
            }
            description={<span className="font-mono text-2xs break-all">{skill.path}</span>}
            control={
              skill.toggleable ? (
                <Switch
                  size="sm"
                  checked={skill.enabled}
                  disabled={busy}
                  onCheckedChange={(checked) => void toggleSkill(skill, checked)}
                  aria-label={gt("Toggle skill {name}", { name: skill.name })}
                />
              ) : null
            }
          />
        );
      })}
    </>
  );
}
