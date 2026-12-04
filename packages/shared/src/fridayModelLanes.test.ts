import { describe, expect, it } from "vite-plus/test";
import {
  matchLaneForConcreteSelection,
  resolveLaneDisplays,
  subProviderBadgeLetters,
  subProviderDisplayName,
  type FridayModelRouting,
} from "./fridayModelLanes.ts";

describe("fridayModelLanes", () => {
  const routing: FridayModelRouting = {
    activeProfile: "daily-normal",
    resolvedProfiles: {
      "daily-normal": {
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        slug: "anthropic/claude-sonnet-4-5",
        name: "Claude Sonnet 4.5",
        variant: "medium",
      },
      "daily-heavy": {
        provider: "anthropic",
        model: "claude-opus-4-5",
        slug: "anthropic/claude-opus-4-5",
        name: "Claude Opus 4.5",
        variant: "high",
      },
      "geeky-normal": {
        provider: "openai",
        model: "gpt-5.4",
        slug: "openai/gpt-5.4",
        name: "GPT-5.4",
        variant: "medium",
      },
      "geeky-heavy": {
        provider: "openai",
        model: "gpt-5.4",
        slug: "openai/gpt-5.4",
        name: "GPT-5.4",
        variant: "xhigh",
      },
    },
    models: [],
  };

  it("resolves all four built-in lanes with short names", () => {
    const lanes = resolveLaneDisplays(routing);
    expect(lanes).not.toBeNull();
    expect(lanes!["daily-normal"].shortName).toBe("Sonnet 4.5");
    expect(lanes!["daily-heavy"].shortName).toBe("Opus 4.5");
    expect(lanes!["geeky-heavy"].variant).toBe("xhigh");
  });

  it("matches concrete selections back to their lane", () => {
    const lanes = resolveLaneDisplays(routing)!;
    expect(
      matchLaneForConcreteSelection({
        modelSlug: "openai/gpt-5.4",
        effort: "xhigh",
        lanes,
      }),
    ).toBe("geeky-heavy");
    expect(
      matchLaneForConcreteSelection({
        modelSlug: "default",
        effort: "medium",
        lanes,
      }),
    ).toBeNull();
  });

  it("maps sub-provider ids to display names and badge letters", () => {
    expect(subProviderDisplayName("anthropic-subscription")).toBe("Anthropic");
    expect(subProviderDisplayName("google-gemini-cli")).toBe("Google");
    expect(subProviderBadgeLetters("Anthropic")).toBe("AN");
    expect(subProviderBadgeLetters("Custom Service")).toBe("CS");
  });
});
