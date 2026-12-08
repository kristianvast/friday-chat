import type { OmoModel } from "../../../../packages/provider-omo/src/modelCatalog.ts";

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
const openaiPrimary = ["chatgpt-subscription", "openai", "opencode"];
const openaiExtended = ["chatgpt-subscription", "openai", "github-copilot", "opencode"];
const openaiDirect = ["chatgpt-subscription", "openai"];

// omo's built-in lane chains (plugin `model_profiles` defaults); the first available model wins.
const builtInLanes: Readonly<Record<LaneId, readonly Candidate[]>> = {
  "daily-normal": [
    { providers: anthropic, model: "claude-opus-5-5", variant: "medium" },
    { providers: anthropic, model: "claude-fable-5-2", variant: "medium" },
    {
      providers: ["kimi-coding", "kimi-for-coding", "moonshotai", "opencode-go"],
      model: "kimi-k3.1-pro",
      variant: "max",
    },
  ],
  "daily-heavy": [
    { providers: anthropic, model: "claude-fable-5-2", variant: "high" },
    { providers: anthropic, model: "claude-fable-5-1", variant: "xhigh" },
  ],
  "geeky-normal": [
    { providers: openaiPrimary, model: "gpt-6.2-astra", variant: "medium" },
    { providers: openaiExtended, model: "gpt-6-astra", variant: "medium" },
    { providers: openaiDirect, model: "gpt-6.2-sol-fast", variant: "medium" },
    { providers: openaiDirect, model: "gpt-6.2-sol", variant: "medium" },
    { providers: openaiDirect, model: "gpt-6.1-sol-fast", variant: "medium" },
    { providers: openaiDirect, model: "gpt-6.1-sol", variant: "medium" },
    { providers: openaiExtended, model: "gpt-5.6-sol", variant: "medium" },
  ],
  "geeky-heavy": [
    { providers: openaiPrimary, model: "gpt-6.2-astra", variant: "high" },
    { providers: openaiExtended, model: "gpt-6-astra", variant: "high" },
  ],
};

export type ResolvedLane = {
  readonly provider: string;
  readonly model: string;
  readonly slug: string;
  readonly name: string;
  readonly variant: string;
  readonly displayName?: string;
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
      const builtIn = builtInLanes[lane];
      const override = (byOverride as Record<string, unknown>)[lane];
      const displayName = customDisplayName(override);
      const chain = overrideCandidates(override, builtIn[0]!.variant) ?? builtIn;
      for (const candidate of chain) {
        for (const provider of candidate.providers) {
          const found = models.find((m) => m.provider === provider && m.id === candidate.model);
          if (found)
            return [
              lane,
              toLane(provider, candidate.model, found.name, candidate.variant, displayName),
            ];
        }
      }
      const first = chain[0] ?? builtIn[0]!;
      return [
        lane,
        toLane(first.providers[0]!, first.model, first.model, first.variant, displayName),
      ];
    }),
  ) as Record<LaneId, ResolvedLane>;
}

function toLane(
  provider: string,
  model: string,
  name: string,
  variant: string,
  displayName?: string,
): ResolvedLane {
  return {
    provider,
    model,
    slug: `${provider}/${model}`,
    name,
    variant,
    ...(displayName ? { displayName } : {}),
  };
}
