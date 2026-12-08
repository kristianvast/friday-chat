import { describe, expect, it } from "vite-plus/test";
import {
  getExplicitLaneDisplayName,
  matchLaneForConcreteSelection,
  resolveLaneDisplayName,
  resolveLaneDisplays,
  resolvePadAxisLabels,
  subProviderBadgeLetters,
  subProviderDisplayName,
  writeLaneProfileEntry,
  writeModelPadLabels,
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

  it("resolves custom profile names and pad axis labels with fallbacks", () => {
    const defaultLaneLabels = {
      "daily-normal": "Daily Normal",
      "daily-heavy": "Daily Heavy",
      "geeky-normal": "Obsessive",
      "geeky-heavy": "Obsessive Heavy",
    } as const;
    const defaultAxisLabels = {
      daily: "Daily",
      geeky: "Obsessive",
      normal: "Normal",
      heavy: "Heavy",
    } as const;

    const customized: FridayModelRouting = {
      ...routing,
      modelPad: { labels: { geeky: "Deep", heavy: "Max" } },
      resolvedProfiles: {
        ...routing.resolvedProfiles!,
        "daily-normal": {
          ...routing.resolvedProfiles!["daily-normal"]!,
          displayName: "Quick Chat",
        },
      },
    };

    expect(resolvePadAxisLabels(customized, defaultAxisLabels)).toEqual({
      daily: "Daily",
      geeky: "Deep",
      normal: "Normal",
      heavy: "Max",
    });
    expect(getExplicitLaneDisplayName("daily-normal", customized)).toBe("Quick Chat");
    expect(getExplicitLaneDisplayName("geeky-heavy", customized)).toBe("");
    expect(
      resolveLaneDisplayName("daily-normal", customized, {
        defaultLaneLabels,
        defaultAxisLabels,
      }),
    ).toBe("Quick Chat");
    expect(
      resolveLaneDisplayName("geeky-heavy", customized, {
        defaultLaneLabels,
        defaultAxisLabels,
        separator: " · ",
      }),
    ).toBe("Deep · Max");
    expect(
      resolveLaneDisplayName("daily-normal", routing, {
        defaultLaneLabels,
        defaultAxisLabels,
      }),
    ).toBe("Daily Normal");
  });

  it("writes lane display names while preserving or seeding models and cleans pad labels", () => {
    const seeded = writeLaneProfileEntry(undefined, "daily-normal", {
      model: "anthropic/claude-sonnet-4-5",
      effort: "medium",
      displayName: "  Speedy  ",
      preserveModels: true,
    });
    expect(seeded["daily-normal"]).toEqual({
      models: [{ model: "anthropic/claude-sonnet-4-5", variant: "medium" }],
      display_name: "Speedy",
    });

    const multiModel = {
      "daily-normal": {
        models: [
          { model: "anthropic/claude-sonnet-4-5", variant: "medium" },
          { model: "openai/gpt-5.4", variant: "low" },
        ],
      },
    };
    const renamed = writeLaneProfileEntry(multiModel, "daily-normal", {
      model: "anthropic/claude-sonnet-4-5",
      effort: "medium",
      displayName: "Primary",
      preserveModels: true,
    });
    expect(renamed["daily-normal"]).toEqual({
      models: multiModel["daily-normal"].models,
      display_name: "Primary",
    });

    const cleared = writeLaneProfileEntry(renamed, "daily-normal", {
      model: "anthropic/claude-sonnet-4-5",
      effort: "medium",
      displayName: null,
      preserveModels: true,
    });
    expect(cleared["daily-normal"]).toEqual({
      models: multiModel["daily-normal"].models,
    });

    expect(writeModelPadLabels({ daily: " Fast ", geeky: "", normal: null })).toEqual({
      labels: { daily: "Fast" },
    });
    expect(writeModelPadLabels({ daily: "  ", geeky: null })).toBeNull();
  });
});
