// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import { z } from "zod";

import {
  ENGINE_BUILTIN_ADDON_DEFINITIONS,
  fileExists,
  listBundledSkills,
  OMO_ADDON_DEFINITIONS,
} from "./fridayAddonCatalog.ts";
import { FridayError, isObject, readJson, updateJson } from "./fridayFiles.ts";
import type { FridayPaths } from "./fridayPaths.ts";

const FORMAT_MODES = ["off", "best-effort", "required"] as const;
const ALL_ADDON_IDS = [
  ...OMO_ADDON_DEFINITIONS.map((item) => item.id),
  ...ENGINE_BUILTIN_ADDON_DEFINITIONS.map((item) => item.id),
] as [string, ...string[]];

export const addonToggleInput = z.strictObject({
  id: z.enum(ALL_ADDON_IDS),
  enabled: z.boolean(),
});

export const skillToggleInput = z.strictObject({
  name: z.string().trim().min(1).max(128),
  source: z.enum(["bundled", "omo", "user", "project"]),
  path: z.string().trim().min(1).max(4096).optional(),
  enabled: z.boolean(),
});

const omoPreferencesSchema = z.object({
  memory: z.object({ enabled: z.boolean().optional() }).loose().optional(),
  computer: z.object({ enabled: z.boolean().optional() }).loose().optional(),
  formatOnMutation: z
    .object({ mode: z.enum(FORMAT_MODES).optional() })
    .loose()
    .optional(),
  telemetry: z.object({ enabled: z.boolean().optional() }).loose().optional(),
  disabled_skills: z.array(z.string()).default([]),
});

const agentSettingsSchema = z.object({
  disabledBuiltinExtensions: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
});

export interface AddonView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly group: "omo" | "engine";
  readonly enabled: boolean;
  readonly configKey: string;
  readonly editable: boolean;
  readonly restartRequired: true;
}

export interface AddonConfigState {
  readonly omoConfigPath: string;
  readonly omoConfigReadOnly: boolean;
  readonly agentSettingsPath: string;
  readonly agentSettingsReadOnly: boolean;
}

export function createAddonPreferences(paths: FridayPaths) {
  const omoJsoncPath = `${paths.omoConfigPath}c`;
  const settingsJsoncPath = `${paths.agentSettingsPath}c`;
  const omoAddons = paths.agent === "casual" ? [] : OMO_ADDON_DEFINITIONS;

  async function readConfigState(): Promise<AddonConfigState> {
    const [omoConfigReadOnly, agentSettingsReadOnly] = await Promise.all([
      fileExists(omoJsoncPath),
      fileExists(settingsJsoncPath),
    ]);
    return {
      omoConfigPath: paths.omoConfigPath,
      omoConfigReadOnly,
      agentSettingsPath: paths.agentSettingsPath,
      agentSettingsReadOnly,
    };
  }

  return {
    listBundledSkills: async () => (paths.agent === "casual" ? [] : listBundledSkills(paths)),

    async readState() {
      const [configState, rawOmo, rawSettings] = await Promise.all([
        readConfigState(),
        readJson(paths.omoConfigPath),
        readJson(paths.agentSettingsPath),
      ]);
      const omo = omoPreferencesSchema.parse(rawOmo);
      const settings = agentSettingsSchema.parse(rawSettings);
      const disabledBuiltins = new Set(settings.disabledBuiltinExtensions);
      const disabledSkills = new Set(omo.disabled_skills);
      const excludedSkillSpecs = new Set(settings.skills);
      const omoEnabledById: Readonly<Record<string, boolean>> = {
        memory: omo.memory?.enabled ?? true,
        computer: omo.computer?.enabled ?? true,
        formatOnMutation: (omo.formatOnMutation?.mode ?? "best-effort") !== "off",
        telemetry: omo.telemetry?.enabled ?? true,
      };
      const addons: AddonView[] = [
        ...omoAddons.map((def) => ({
          ...def,
          enabled: omoEnabledById[def.id] ?? true,
          editable: !configState.omoConfigReadOnly,
          restartRequired: true as const,
        })),
        ...ENGINE_BUILTIN_ADDON_DEFINITIONS.map((def) => ({
          ...def,
          enabled: !disabledBuiltins.has(def.id),
          editable: !configState.agentSettingsReadOnly,
          restartRequired: true as const,
        })),
      ];
      return { configState, addons, disabledSkills, excludedSkillSpecs };
    },

    isLocalSkillEnabled(skillPath: string, excludedSkillSpecs: ReadonlySet<string>): boolean {
      const resolved = NodePath.resolve(skillPath);
      const relative = NodePath.relative(paths.omoAgentDir, resolved);
      return !excludedSkillSpecs.has(`-${resolved}`) && !excludedSkillSpecs.has(`-${relative}`);
    },

    async toggleAddon(input: z.infer<typeof addonToggleInput>): Promise<AddonView> {
      const parsed = addonToggleInput.safeParse(input);
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid add-on toggle request." });
      const { id, enabled } = parsed.data;
      const omoDef = omoAddons.find((item) => item.id === id);
      if (omoDef) {
        if (await fileExists(omoJsoncPath)) {
          throw new FridayError({
            status: 409,
            detail: "Edit ~/.omo/omo.jsonc directly; it takes precedence over omo.json.",
          });
        }
        await updateJson(paths.omoConfigPath, (current) => {
          switch (omoDef.id) {
            case "memory":
              return {
                ...current,
                memory: { ...(isObject(current["memory"]) ? current["memory"] : {}), enabled },
              };
            case "computer":
              return {
                ...current,
                computer: {
                  ...(isObject(current["computer"]) ? current["computer"] : {}),
                  enabled,
                },
              };
            case "formatOnMutation":
              return {
                ...current,
                formatOnMutation: {
                  ...(isObject(current["formatOnMutation"]) ? current["formatOnMutation"] : {}),
                  mode: enabled ? "best-effort" : "off",
                },
              };
            case "telemetry":
              return {
                ...current,
                telemetry: {
                  ...(isObject(current["telemetry"]) ? current["telemetry"] : {}),
                  enabled,
                },
              };
          }
        });
        return { ...omoDef, enabled, editable: true, restartRequired: true };
      }

      const engineDef = ENGINE_BUILTIN_ADDON_DEFINITIONS.find((item) => item.id === id);
      if (!engineDef) throw new FridayError({ status: 404, detail: "Unknown add-on." });
      if (await fileExists(settingsJsoncPath)) {
        throw new FridayError({
          status: 409,
          detail: "Edit agent settings.jsonc directly; it takes precedence over settings.json.",
        });
      }
      await updateJson(paths.agentSettingsPath, (current) => {
        const parsedSettings = agentSettingsSchema.parse(current);
        const disabled = new Set(parsedSettings.disabledBuiltinExtensions);
        if (enabled) disabled.delete(engineDef.id);
        else disabled.add(engineDef.id);
        return { ...current, disabledBuiltinExtensions: [...disabled].sort() };
      });
      return { ...engineDef, enabled, editable: true, restartRequired: true };
    },

    async toggleSkill(input: z.infer<typeof skillToggleInput>) {
      const parsed = skillToggleInput.safeParse(input);
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid skill toggle request." });
      const { name, source, path: skillPath, enabled } = parsed.data;
      if (source === "bundled") {
        if (await fileExists(omoJsoncPath)) {
          throw new FridayError({
            status: 409,
            detail: "Edit ~/.omo/omo.jsonc directly; it takes precedence over omo.json.",
          });
        }
        await updateJson(paths.omoConfigPath, (current) => {
          const parsedOmo = omoPreferencesSchema.parse(current);
          const disabled = new Set(parsedOmo.disabled_skills);
          if (enabled) disabled.delete(name);
          else disabled.add(name);
          return { ...current, disabled_skills: [...disabled].sort() };
        });
        return { name, source, enabled };
      }
      if (!skillPath || !NodePath.isAbsolute(skillPath) || skillPath.includes("\0"))
        throw new FridayError({ status: 400, detail: "Absolute skill path is required." });
      if (await fileExists(settingsJsoncPath)) {
        throw new FridayError({
          status: 409,
          detail: "Edit agent settings.jsonc directly; it takes precedence over settings.json.",
        });
      }
      const resolved = NodePath.resolve(skillPath);
      const excludeAbs = `-${resolved}`;
      const excludeRel = `-${NodePath.relative(paths.omoAgentDir, resolved)}`;
      await updateJson(paths.agentSettingsPath, (current) => {
        const parsedSettings = agentSettingsSchema.parse(current);
        const filtered = parsedSettings.skills.filter(
          (entry) => entry !== excludeAbs && entry !== excludeRel,
        );
        if (!enabled) filtered.push(excludeAbs);
        return { ...current, skills: filtered };
      });
      return { name, source, path: resolved, enabled };
    },
  };
}
