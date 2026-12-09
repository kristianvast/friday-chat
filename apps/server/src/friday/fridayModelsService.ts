import {
  readOmoModels,
  type OmoModel,
} from "../../../../packages/provider-omo/src/modelCatalog.ts";
import { z } from "zod";

import { FridayError, readJson, updateJson, type JsonObject } from "./fridayFiles.ts";
import { applyLaneDefaults, resolveLanes } from "./fridayModelLanes.ts";
import type { FridayPaths } from "./fridayPaths.ts";

const name = z.string().trim().min(1).max(500);
const padAxisLabel = z.string().trim().max(120);
const modelPadPatch = z.strictObject({
  labels: z
    .strictObject({
      daily: padAxisLabel.nullable().optional(),
      geeky: padAxisLabel.nullable().optional(),
      normal: padAxisLabel.nullable().optional(),
      heavy: padAxisLabel.nullable().optional(),
    })
    .optional(),
});
const setting = z.union([name, z.record(name, z.unknown()), z.null()]);
const assignments = z.record(name, setting);

export const modelRoutingPatch = z.strictObject({
  profiles: z.record(name, z.record(name, z.unknown())).optional(),
  categories: assignments.optional(),
  agents: assignments.optional(),
  activeProfile: name.nullable().optional(),
  modelPad: modelPadPatch.nullable().optional(),
  defaultModel: name.nullable().optional(),
  thinkingLevel: z
    .enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"])
    .nullable()
    .optional(),
});

type RoutingPatch = z.infer<typeof modelRoutingPatch>;
// omo reads its lanes from model_profiles and the chosen lane from model_profile; its config is
// strict, so the startup model lives in each agent's settings.json, where the engine reads it.
const omoKeys: Record<string, string> = {
  profiles: "model_profiles",
  activeProfile: "model_profile",
  modelPad: "model_pad",
  categories: "categories",
  agents: "agents",
};

function normalizeModelPad(patch: RoutingPatch["modelPad"]): JsonObject | undefined {
  if (!patch?.labels) return undefined;
  const cleaned = Object.fromEntries(
    Object.entries(patch.labels).flatMap(([axis, raw]) => {
      const value = text(raw);
      return value ? [[axis, value]] : [];
    }),
  );
  return Object.keys(cleaned).length > 0 ? { labels: cleaned } : undefined;
}
const text = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

function routingFields(config: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(omoKeys).flatMap(([field, key]) =>
      Object.hasOwn(config, key) ? [[field, config[key]]] : [],
    ),
  );
}

function startupFields(settings: JsonObject) {
  const provider = text(settings["defaultProvider"]);
  const model = text(settings["defaultModel"]);
  return {
    defaultModel: provider && model ? `${provider}/${model}` : model,
    thinkingLevel: text(settings["defaultThinkingLevel"]),
  };
}

function writeStartup(settings: JsonObject, patch: RoutingPatch): JsonObject {
  const next = { ...settings };
  if (patch.defaultModel !== undefined) {
    delete next["defaultProvider"];
    delete next["defaultModel"];
    const slash = patch.defaultModel?.indexOf("/") ?? -1;
    if (patch.defaultModel && slash > 0) {
      next["defaultProvider"] = patch.defaultModel.slice(0, slash);
      next["defaultModel"] = patch.defaultModel.slice(slash + 1);
    } else if (patch.defaultModel) next["defaultModel"] = patch.defaultModel;
  }
  if (patch.thinkingLevel !== undefined) {
    if (patch.thinkingLevel) next["defaultThinkingLevel"] = patch.thinkingLevel;
    else delete next["defaultThinkingLevel"];
  }
  return next;
}

type Catalog =
  | { readonly models: readonly OmoModel[]; readonly modelsError?: never }
  | { readonly models: readonly OmoModel[]; readonly modelsError: string };

export function createFridayModelsService(paths: FridayPaths) {
  let cached: { readonly expires: number; readonly data: Catalog } | undefined;
  let pending: Promise<Catalog> | undefined;
  function load(): Promise<Catalog> {
    pending ??= readOmoModels({
      binary: paths.engineBinary(),
      cwd: paths.homeDir,
      env: paths.engineEnv,
    })
      .then<Catalog, Catalog>(
        (models) => ({ models }),
        () => ({
          models: cached?.data.models ?? [],
          modelsError: "OmO model catalog is unavailable.",
        }),
      )
      .then((data) => {
        cached = { data, expires: performance.now() + 15_000 };
        return data;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }
  // Starting omo to list models takes seconds, so a stale list answers now and is re-read behind it.
  function catalog(forceRefresh: boolean): Promise<Catalog> {
    if (forceRefresh || !cached) return load();
    if (cached.expires <= performance.now()) void load();
    return Promise.resolve(cached.data);
  }

  return {
    async getModelRouting(forceRefresh = false) {
      await applyLaneDefaults(paths);
      const [config, settings, models] = await Promise.all([
        readJson(paths.omoConfigPath),
        readJson(paths.agentSettingsPath),
        catalog(forceRefresh),
      ]);
      return {
        ...routingFields(config),
        ...startupFields(settings),
        resolvedProfiles: resolveLanes(config["model_profiles"], models.models),
        ...models,
      };
    },
    async saveModelRouting(patch: RoutingPatch) {
      const result = modelRoutingPatch.safeParse(patch);
      if (!result.success)
        throw new FridayError({ status: 400, detail: "Invalid model routing settings." });
      const changes = Object.fromEntries(
        Object.entries(omoKeys).flatMap(([field, key]) => {
          if (field === "modelPad") return [];
          const value = result.data[field as keyof RoutingPatch];
          return value === undefined ? [] : [[key, value]];
        }),
      );
      const next = await updateJson(paths.omoConfigPath, (config) => {
        const updated: JsonObject = { ...config, ...changes };
        if (result.data.modelPad !== undefined) {
          const normalizedPad = normalizeModelPad(result.data.modelPad);
          if (normalizedPad) updated["model_pad"] = normalizedPad;
          else delete updated["model_pad"];
        }
        return updated;
      });
      let settings: JsonObject = {};
      if (result.data.defaultModel !== undefined || result.data.thinkingLevel !== undefined) {
        for (const settingsPath of paths.startupSettingsPaths) {
          settings = await updateJson(settingsPath, (current) =>
            writeStartup(current, result.data),
          );
        }
      } else settings = await readJson(paths.agentSettingsPath);
      return { ...routingFields(next), ...startupFields(settings) };
    },
  };
}
