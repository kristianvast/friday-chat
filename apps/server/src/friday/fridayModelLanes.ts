import * as NodeUtil from "node:util";

import type { OmoModel } from "../../../../packages/provider-omo/src/modelCatalog.ts";
import { atomicWrite, object, readJson, updateJson, type JsonObject } from "./fridayFiles.ts";
import type { FridayPaths } from "./fridayPaths.ts";

const laneIds = ["daily-normal", "daily-heavy", "geeky-normal", "geeky-heavy"] as const;
export type LaneId = (typeof laneIds)[number];

type Candidate = {
  readonly providers: readonly string[];
  readonly model: string;
  readonly variant: string;
};

const anthropic = [
  "anthropic-subscription",
  "anthropic",
  "anthropic-api",
  "github-copilot",
  "opencode",
];

const chain = (providers: readonly string[], model: string, variant: string) =>
  providers.map((provider) => ({ model: `${provider}/${model}`, variant }));

// Friday's lane chains, in omo's `model_profiles` shape; the first available model wins.
const laneDefaults: Readonly<Record<LaneId, readonly JsonObject[]>> = {
  "daily-normal": chain(anthropic, "claude-sonnet-5-5", "medium"),
  "daily-heavy": chain(anthropic, "claude-opus-5-5", "high"),
  "geeky-normal": chain(["friday-cloud", "google"], "gemini-4-neon", "medium"),
  "geeky-heavy": chain(["chatgpt-subscription", "openai"], "gpt-6.1-sol", "high"),
};

// omo runs its own built-in chains, so Friday's are written into omo.json. A lane that is empty
// or still holds the chain Friday last wrote takes the current one; a lane the user changed stays.
export async function applyLaneDefaults(
  paths: Pick<FridayPaths, "omoConfigPath" | "laneDefaultsPath">,
): Promise<void> {
  const written = await readJson(paths.laneDefaultsPath);
  const withDefaults = (config: JsonObject) => {
    const profiles = object(config["model_profiles"]);
    const stale = laneIds.filter((lane) => {
      const models = object(profiles[lane])["models"];
      return (
        !NodeUtil.isDeepStrictEqual(models, laneDefaults[lane]) &&
        (models === undefined || NodeUtil.isDeepStrictEqual(models, written[lane]))
      );
    });
    if (stale.length === 0) return null;
    const next = { ...profiles };
    for (const lane of stale)
      next[lane] = { ...object(profiles[lane]), models: laneDefaults[lane] };
    return { ...config, model_profiles: next };
  };
  if (withDefaults(await readJson(paths.omoConfigPath)))
    await updateJson(paths.omoConfigPath, (config) => withDefaults(config) ?? config);
  if (!NodeUtil.isDeepStrictEqual(written, laneDefaults))
    await atomicWrite(paths.laneDefaultsPath, `${JSON.stringify(laneDefaults, null, 2)}\n`);
}

export type ResolvedLane = {
  readonly provider: string;
  readonly model: string;
  readonly slug: string;
  readonly name: string;
  readonly variant: string;
  readonly displayName?: string;
  readonly custom?: true;
};

function customDisplayName(entry: unknown): string | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const raw = (entry as { readonly display_name?: unknown }).display_name;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function overrideCandidates(entry: unknown, fallbackVariant: string): Candidate[] | null {
  if (typeof entry !== "object" || entry === null) return null;
  const models = (entry as { readonly models?: unknown }).models;
  if (!Array.isArray(models) || models.length === 0) return null;
  return models.flatMap((item): Candidate[] => {
    const spec = typeof item === "string" ? { model: item } : item;
    if (typeof spec !== "object" || spec === null || typeof spec.model !== "string") return [];
    const slash = spec.model.indexOf("/");
    if (slash <= 0) return [];
    const variant = typeof spec.variant === "string" ? spec.variant : fallbackVariant;
    return [
      { providers: [spec.model.slice(0, slash)], model: spec.model.slice(slash + 1), variant },
    ];
  });
}

export function resolveLanes(
  overrides: unknown,
  models: readonly OmoModel[],
): Record<LaneId, ResolvedLane> {
  const byOverride = typeof overrides === "object" && overrides !== null ? overrides : {};
  return Object.fromEntries(
    laneIds.map((lane) => {
      const builtIn = overrideCandidates({ models: laneDefaults[lane] }, "medium")!;
      const override = (byOverride as Record<string, unknown>)[lane];
      const displayName = customDisplayName(override);
      const custom = isCustomLane(lane, override);
      const candidates = overrideCandidates(override, builtIn[0]!.variant) ?? builtIn;
      for (const candidate of candidates) {
        for (const provider of candidate.providers) {
          const found = models.find((m) => m.provider === provider && m.id === candidate.model);
          if (found)
            return [
              lane,
              toLane(provider, candidate.model, found.name, candidate.variant, displayName, custom),
            ];
        }
      }
      const first = candidates[0] ?? builtIn[0]!;
      return [
        lane,
        toLane(first.providers[0]!, first.model, first.model, first.variant, displayName, custom),
      ];
    }),
  ) as Record<LaneId, ResolvedLane>;
}

function isCustomLane(lane: LaneId, override: unknown): boolean {
  const models = object(override)["models"];
  return (
    Array.isArray(models) &&
    models.length > 0 &&
    !NodeUtil.isDeepStrictEqual(models, laneDefaults[lane])
  );
}

function toLane(
  provider: string,
  model: string,
  name: string,
  variant: string,
  displayName: string | undefined,
  custom: boolean,
): ResolvedLane {
  return {
    provider,
    model,
    slug: `${provider}/${model}`,
    name,
    variant,
    ...(displayName ? { displayName } : {}),
    ...(custom ? { custom: true as const } : {}),
  };
}
