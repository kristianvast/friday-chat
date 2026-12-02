import { useGT } from "gt-react";

import type { FridayExtensionEntry, FridaySkillEntry } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { SettingsRow } from "../settingsLayout";
import { FridayEmptyRow } from "./fridayShared";

function sourceBadgeVariant(source: string) {
  if (source === "omo") return "success" as const;
  if (source === "project") return "info" as const;
  if (source === "plugin") return "warning" as const;
  return "secondary" as const;
}

export function SkillsListTab({
  skills,
  filtered,
}: {
  readonly skills: readonly FridaySkillEntry[];
  readonly filtered: boolean;
}) {
  const gt = useGT();
  if (skills.length === 0) {
    return (
      <FridayEmptyRow
        title={filtered ? gt("No skills match your search") : gt("No skills discovered")}
        description={gt(
          "Skills are loaded from OmO, user ~/.agents/skills, project folders, and plugins.",
        )}
      />
    );
  }
  return (
    <>
      {skills.map((skill) => (
        <SettingsRow
          key={`${skill.source}:${skill.path}`}
          title={
            <span className="flex flex-wrap items-center gap-2">
              <span>{skill.name}</span>
              <Badge variant={sourceBadgeVariant(skill.source)} size="sm">
                {skill.source}
              </Badge>
            </span>
          }
          description={<span className="font-mono text-2xs break-all">{skill.path}</span>}
        />
      ))}
    </>
  );
}

export function ExtensionsListTab({
  extensions,
  filtered,
}: {
  readonly extensions: readonly FridayExtensionEntry[];
  readonly filtered: boolean;
}) {
  const gt = useGT();
  if (extensions.length === 0) {
    return (
      <FridayEmptyRow
        title={filtered ? gt("No extensions match your search") : gt("No extensions loaded")}
        description={gt("Extensions placed in the OmO agent extensions directory appear here.")}
      />
    );
  }
  return (
    <>
      {extensions.map((extension) => (
        <SettingsRow
          key={extension.path}
          title={<span className="font-mono text-xs">{extension.name}</span>}
          description={<span className="font-mono text-2xs break-all">{extension.path}</span>}
        />
      ))}
    </>
  );
}
