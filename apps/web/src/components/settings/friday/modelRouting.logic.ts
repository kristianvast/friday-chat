import {
  getExplicitLaneDisplayName,
  stripFridayCloudSuffix,
  writeLaneProfileEntry,
} from "@t3tools/shared/fridayModelLanes";
import type {
  FridayAuthProvider,
  FridayModelRouting,
  FridayOmoModel,
  FridayThinkingLevel,
} from "../../../lib/fridayApi";

export const THINKING_LEVELS: readonly FridayThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export type BuiltinLaneId = "daily-normal" | "daily-heavy" | "geeky-normal" | "geeky-heavy";

export const BUILTIN_LANES: readonly { readonly id: BuiltinLaneId }[] = [
  { id: "daily-normal" },
  { id: "daily-heavy" },
  { id: "geeky-normal" },
  { id: "geeky-heavy" },
];

export const PAD_GRID_ORDER: readonly BuiltinLaneId[] = [
  "daily-heavy",
  "geeky-heavy",
  "daily-normal",
  "geeky-normal",
];

export const DEFAULT_LANE_ID: BuiltinLaneId = "daily-normal";

export type ProviderGroup = "subscriptions" | "api_keys" | "gateways";

const INITIAL_OVERRIDES: Readonly<Record<string, string>> = {
  "anthropic-subscription": "CL",
  "chatgpt-subscription": "CG",
  "github-copilot": "GH",
  anthropic: "AN",
  openai: "OA",
  google: "GG",
  openrouter: "OR",
  xai: "XA",
  ollama: "OL",
};

const GATEWAY_IDS = new Set(["openrouter", "ollama"]);

function isThinkingLevel(value: unknown): value is FridayThinkingLevel {
  return typeof value === "string" && THINKING_LEVELS.includes(value as FridayThinkingLevel);
}

export function modelSlug(model: Pick<FridayOmoModel, "id" | "provider">): string {
  return model.id.includes("/") ? model.id : `${model.provider}/${model.id}`;
}

export interface ResolvedLane {
  readonly id: BuiltinLaneId;
  readonly model: string;
  readonly effort: FridayThinkingLevel;
  readonly displayName: string;
  readonly customized: boolean;
}

export function resolveLane(laneId: BuiltinLaneId, routing: FridayModelRouting): ResolvedLane {
  const profile = routing.resolvedProfiles?.[laneId];
  return {
    id: laneId,
    model: profile?.slug ?? "",
    effort: isThinkingLevel(profile?.variant) ? profile.variant : "medium",
    displayName: getExplicitLaneDisplayName(laneId, routing),
    customized: profile?.custom === true,
  };
}

export function writeLaneProfile(
  existingProfiles: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined,
  laneId: BuiltinLaneId,
  model: string,
  effort: FridayThinkingLevel,
  options?: {
    readonly displayName?: string | null;
    readonly preserveModels?: boolean;
  },
): Record<string, Record<string, unknown>> {
  return writeLaneProfileEntry(existingProfiles, laneId, {
    model,
    effort,
    ...(options?.displayName !== undefined ? { displayName: options.displayName } : {}),
    ...(options?.preserveModels !== undefined ? { preserveModels: options.preserveModels } : {}),
  });
}

export function formatModelName(slug: string, models: readonly FridayOmoModel[]): string {
  const found = models.find((m) => modelSlug(m) === slug || m.id === slug);
  if (found?.name) return stripFridayCloudSuffix(found.name);
  const tail = slug.includes("/") ? slug.slice(slug.indexOf("/") + 1) : slug;
  return tail
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function providerInitials(id: string, label: string): string {
  const preset = INITIAL_OVERRIDES[id];
  if (preset) return preset;
  const words = label
    .trim()
    .split(/[\s/_-]+/)
    .filter((word) => word.length > 0);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  }
  return (label.trim().slice(0, 2) || id.slice(0, 2)).toUpperCase();
}

export function classifyProviderGroup(
  provider: Pick<FridayAuthProvider, "id" | "authType">,
  customServerIds: ReadonlySet<string>,
): ProviderGroup {
  if (provider.authType === "oauth") return "subscriptions";
  if (
    provider.authType === "custom" ||
    GATEWAY_IDS.has(provider.id) ||
    customServerIds.has(provider.id)
  ) {
    return "gateways";
  }
  return "api_keys";
}
