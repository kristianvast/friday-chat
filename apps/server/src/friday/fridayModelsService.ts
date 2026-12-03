import {
  readOmoModels,
  type OmoModel,
} from "../../../../packages/provider-omo/src/modelCatalog.ts";
import { z } from "zod";

import { FridayError, readJson, updateJson, type JsonObject } from "./fridayFiles.ts";
import type { FridayPaths } from "./fridayPaths.ts";

const name = z.string().trim().min(1).max(500);
const setting = z.union([name, z.record(name, z.unknown()), z.null()]);
const assignments = z.record(name, setting);

export const modelRoutingPatch = z.strictObject({
  profiles: z.record(name, z.record(name, z.unknown())).optional(),
  categories: assignments.optional(),
  agents: assignments.optional(),
  activeProfile: name.nullable().optional(),
  defaultModel: name.nullable().optional(),
  favorites: z.array(name).max(1_000).optional(),
  thinkingLevel: z
    .enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"])
    .nullable()
    .optional(),
});

type RoutingPatch = z.infer<typeof modelRoutingPatch>;
// omo reads its lanes from model_profiles and the chosen lane from model_profile.
const omoKeys: Record<string, string> = {
  profiles: "model_profiles",
  activeProfile: "model_profile",
};
const fields = Object.keys(modelRoutingPatch.shape);
const omoKey = (field: string) => omoKeys[field] ?? field;

function routingFields(config: JsonObject): JsonObject {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const key = omoKey(field);
      return Object.hasOwn(config, key) ? [[field, config[key]]] : [];
    }),
  );
}

type Catalog =
  | { readonly models: readonly OmoModel[]; readonly modelsError?: never }
  | { readonly models: readonly OmoModel[]; readonly modelsError: string };

export function createFridayModelsService(paths: FridayPaths) {
  let cached: { readonly expires: number; readonly data: Catalog } | undefined;
  let pending: Promise<Catalog> | undefined;
  function catalog(forceRefresh: boolean): Promise<Catalog> {
    if (pending) return pending;
    if (!forceRefresh && cached && cached.expires > performance.now())
      return Promise.resolve(cached.data);
    pending = readOmoModels({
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

  return {
    async getModelRouting(forceRefresh = false) {
      const [config, models] = await Promise.all([
        readJson(paths.omoConfigPath),
        catalog(forceRefresh),
      ]);
      return { ...routingFields(config), ...models };
    },
    async saveModelRouting(patch: RoutingPatch) {
      const result = modelRoutingPatch.safeParse(patch);
      if (!result.success)
        throw new FridayError({ status: 400, detail: "Invalid model routing settings." });
      const changes = Object.fromEntries(
        Object.entries(result.data).flatMap(([field, value]) =>
          value === undefined ? [] : [[omoKey(field), value]],
        ),
      );
      const next = await updateJson(paths.omoConfigPath, (config) => ({ ...config, ...changes }));
      return routingFields(next);
    },
  };
}
