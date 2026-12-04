export type FridayThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface FridayResolvedModelProfile {
  readonly provider: string;
  readonly model: string;
  readonly slug: string;
  readonly name: string;
  readonly variant: string;
}

export interface FridayOmoModel {
  readonly id: string;
  readonly provider: string;
  readonly name?: string;
  readonly reasoning?: boolean;
  readonly contextWindow?: number;
}

export interface FridayModelRouting {
  readonly profiles?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly categories?: Readonly<Record<string, string | Readonly<Record<string, unknown>> | null>>;
  readonly agents?: Readonly<Record<string, string | Readonly<Record<string, unknown>> | null>>;
  readonly activeProfile?: string | null;
  readonly defaultModel?: string | null;
  readonly thinkingLevel?: FridayThinkingLevel | null;
  readonly resolvedProfiles?: Readonly<Record<string, FridayResolvedModelProfile>>;
  readonly models: readonly FridayOmoModel[];
  readonly modelsError?: string;
}

export interface LaneModelOption {
  readonly slug: string;
  readonly name: string;
  readonly shortName?: string | undefined;
  readonly subProvider?: string | undefined;
  readonly resolvesTo?: string | undefined;
}

export const BUILT_IN_LANE_IDS = [
  "daily-normal",
  "daily-heavy",
  "geeky-normal",
  "geeky-heavy",
] as const;

export type BuiltInLaneId = (typeof BUILT_IN_LANE_IDS)[number];

export function isBuiltInLaneId(value: string | null | undefined): value is BuiltInLaneId {
  return BUILT_IN_LANE_IDS.some((id) => id === value);
}

export const LANE_PAD_GEOMETRY: Readonly<
  Record<
    BuiltInLaneId,
    {
      readonly col: 0 | 1;
      readonly row: 0 | 1;
      readonly restX: number;
      readonly restY: number;
    }
  >
> = {
  "daily-heavy": { col: 0, row: 0, restX: 28, restY: 32 },
  "geeky-heavy": { col: 1, row: 0, restX: 72, restY: 32 },
  "daily-normal": { col: 0, row: 1, restX: 28, restY: 68 },
  "geeky-normal": { col: 1, row: 1, restX: 72, restY: 68 },
};

export function laneForGridCell(col: 0 | 1, row: 0 | 1): BuiltInLaneId {
  if (col === 0 && row === 0) return "daily-heavy";
  if (col === 1 && row === 0) return "geeky-heavy";
  if (col === 0 && row === 1) return "daily-normal";
  return "geeky-normal";
}

export function laneAtNormalizedPoint(xPercent: number, yPercent: number): BuiltInLaneId {
  const col: 0 | 1 = xPercent < 50 ? 0 : 1;
  const row: 0 | 1 = yPercent < 50 ? 0 : 1;
  return laneForGridCell(col, row);
}

export interface ResolvedLaneDisplay {
  readonly laneId: BuiltInLaneId;
  readonly provider: string;
  readonly model: string;
  readonly slug: string;
  readonly shortName: string;
  readonly variant: string;
}

function formatLaneModelShortName(raw: string): string {
  const afterSlash = raw.includes("/") ? raw.slice(raw.indexOf("/") + 1) : raw;
  const trimmed = afterSlash.trim();
  if (!trimmed) return raw;

  if (/^claude[\s-]/i.test(trimmed)) {
    const rest = trimmed.replace(/^claude[\s-]+/i, "");
    const claudeMatch = /^([a-z]+)[\s-]+(\d+)(?:[\s.-](\d+))?(?:[\s-]+(.+))?$/i.exec(rest);
    if (claudeMatch) {
      const family = claudeMatch[1] ?? "";
      const major = claudeMatch[2] ?? "";
      const minor = claudeMatch[3];
      const suffix = claudeMatch[4]?.trim();
      const titled = family.charAt(0).toUpperCase() + family.slice(1).toLowerCase();
      const version = minor ? `${major}.${minor}` : major;
      return suffix ? `${titled} ${version} ${suffix}` : `${titled} ${version}`;
    }
    return rest;
  }

  const gptMatch = /^gpt[\s-]+(\d+(?:\.\d+)?)(?:[\s-]+(.+))?$/i.exec(trimmed);
  if (gptMatch) {
    const version = gptMatch[1] ?? "";
    const rest = gptMatch[2]
      ? gptMatch[2]
          .split(/[\s-]+/)
          .filter(Boolean)
          .map((token) => token.charAt(0).toUpperCase() + token.slice(1).toLowerCase())
          .join(" ")
      : "";
    return rest ? `GPT-${version} ${rest}` : `GPT-${version}`;
  }

  if (trimmed.includes(" ")) {
    return trimmed;
  }

  return trimmed
    .split("-")
    .filter(Boolean)
    .map((part) => {
      if (/^\d/.test(part)) return part;
      if (/^(gpt|glm|o\d|r\d)$/i.test(part)) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

function findAvailableOption(
  options: ReadonlyArray<LaneModelOption> | undefined,
  modelId: string,
  preferredProviders?: readonly string[],
): LaneModelOption | undefined {
  if (!options || options.length === 0) return undefined;
  if (preferredProviders) {
    for (const provider of preferredProviders) {
      const exact = options.find((opt) => opt.slug === `${provider}/${modelId}`);
      if (exact) return exact;
    }
  }
  return options.find((opt) => opt.slug === modelId || opt.slug.endsWith(`/${modelId}`));
}

function splitSlug(slug: string): { readonly provider: string; readonly model: string } {
  const slash = slug.indexOf("/");
  if (slash > 0 && slash < slug.length - 1) {
    return { provider: slug.slice(0, slash), model: slug.slice(slash + 1) };
  }
  return { provider: "", model: slug };
}

function fromResolvedProfile(
  laneId: BuiltInLaneId,
  profile: FridayResolvedModelProfile,
  availableOptions?: ReadonlyArray<LaneModelOption>,
): ResolvedLaneDisplay {
  const exactOption =
    availableOptions?.find((opt) => opt.slug === profile.slug) ??
    findAvailableOption(availableOptions, profile.model, [profile.provider]);
  const slug = exactOption?.slug ?? profile.slug;
  const parts = splitSlug(slug);
  const rawName = exactOption?.name ?? profile.name;
  return {
    laneId,
    provider: parts.provider || profile.provider,
    model: parts.model || profile.model,
    slug,
    shortName: formatLaneModelShortName(rawName),
    variant: profile.variant,
  };
}

export function resolveLaneDisplays(
  routing: FridayModelRouting | null,
  availableOptions?: ReadonlyArray<LaneModelOption>,
): Readonly<Record<BuiltInLaneId, ResolvedLaneDisplay>> | null {
  const profiles = routing?.resolvedProfiles;
  if (!profiles) return null;
  const out = {} as Record<BuiltInLaneId, ResolvedLaneDisplay>;
  for (const laneId of BUILT_IN_LANE_IDS) {
    const profile = profiles[laneId];
    if (!profile) return null;
    out[laneId] = fromResolvedProfile(laneId, profile, availableOptions);
  }
  return out;
}

export function matchLaneForConcreteSelection(input: {
  readonly modelSlug: string;
  readonly effort: string | null | undefined;
  readonly lanes: Readonly<Record<BuiltInLaneId, ResolvedLaneDisplay>>;
}): BuiltInLaneId | null {
  const { modelSlug, effort, lanes } = input;
  if (!modelSlug || modelSlug === "default") return null;
  const normalizedEffort = effort?.toLowerCase();
  const bySlugAndEffort = BUILT_IN_LANE_IDS.find((id) => {
    const lane = lanes[id];
    return lane.slug === modelSlug && normalizedEffort === lane.variant.toLowerCase();
  });
  if (bySlugAndEffort) return bySlugAndEffort;
  const byModelAndEffort = BUILT_IN_LANE_IDS.find((id) => {
    const lane = lanes[id];
    return (
      splitSlug(modelSlug).model === lane.model && normalizedEffort === lane.variant.toLowerCase()
    );
  });
  if (byModelAndEffort) return byModelAndEffort;
  if (!normalizedEffort) {
    const bySlug = BUILT_IN_LANE_IDS.find((id) => lanes[id].slug === modelSlug);
    if (bySlug) return bySlug;
  }
  return null;
}

const KNOWN_SUBPROVIDER_LABELS: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  "anthropic-subscription": "Anthropic",
  "anthropic-api": "Anthropic",
  google: "Google",
  "google-gemini-cli": "Google",
  "google-antigravity": "Google",
  "ollama-cloud": "Ollama Cloud",
  ollama: "Ollama",
  openai: "OpenAI",
  "chatgpt-subscription": "OpenAI",
  "openai-codex": "OpenAI",
  "vertex-ai": "Vertex AI Model Garden",
  "vertex-ai-model-garden": "Vertex AI Model Garden",
  "vertex-garden": "Vertex AI Model Garden",
  "google-vertex": "Vertex AI Model Garden",
  "github-copilot": "GitHub Copilot",
  openrouter: "OpenRouter",
  opencode: "OpenCode",
  "opencode-go": "OpenCode",
  xai: "xAI",
  "kimi-coding": "Kimi",
  "kimi-for-coding": "Kimi",
  moonshotai: "Moonshot AI",
};

const KNOWN_SUBPROVIDER_BADGES: Readonly<Record<string, string>> = {
  Anthropic: "AN",
  Google: "GO",
  "Ollama Cloud": "OC",
  Ollama: "OL",
  OpenAI: "OP",
  "Vertex AI Model Garden": "VA",
  "GitHub Copilot": "GC",
  OpenRouter: "OR",
  OpenCode: "OC",
  xAI: "XA",
  Kimi: "KI",
  "Moonshot AI": "MA",
};

export function subProviderDisplayName(rawId: string): string {
  const key = rawId.trim().toLowerCase();
  const known = KNOWN_SUBPROVIDER_LABELS[key];
  if (known) return known;
  return rawId
    .trim()
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function subProviderBadgeLetters(displayName: string): string {
  const known = KNOWN_SUBPROVIDER_BADGES[displayName];
  if (known) return known;
  const words = displayName.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  }
  return displayName.trim().slice(0, 2).toUpperCase() || "AI";
}
