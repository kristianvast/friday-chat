import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../../test/render";
import type { FridayModelRouting } from "../../../lib/fridayApi";
import { ModelRoutingSection } from "./ModelRoutingSection";

const baseRouting: FridayModelRouting = {
  activeProfile: "daily-normal",
  models: [
    { id: "claude-opus-5-5", provider: "anthropic", name: "Claude Opus 5.5" },
    { id: "gpt-6.2-astra", provider: "openai", name: "GPT-6.2 Astra" },
  ],
  resolvedProfiles: {
    "daily-normal": {
      provider: "anthropic",
      model: "claude-opus-5-5",
      slug: "anthropic/claude-opus-5-5",
      name: "Claude Opus 5.5",
      variant: "medium",
    },
    "daily-heavy": {
      provider: "anthropic",
      model: "claude-opus-5-5",
      slug: "anthropic/claude-opus-5-5",
      name: "Claude Opus 5.5",
      variant: "high",
    },
    "geeky-normal": {
      provider: "openai",
      model: "gpt-6.2-astra",
      slug: "openai/gpt-6.2-astra",
      name: "GPT-6.2 Astra",
      variant: "medium",
    },
    "geeky-heavy": {
      provider: "openai",
      model: "gpt-6.2-astra",
      slug: "openai/gpt-6.2-astra",
      name: "GPT-6.2 Astra",
      variant: "high",
    },
  },
};

it("renames a profile and pad axes in ModelRoutingSection", async () => {
  const onSaveLane = vi.fn();
  const onSavePadLabels = vi.fn();

  await using _screen = await render(
    <ModelRoutingSection
      routing={baseRouting}
      refreshing={false}
      saving={false}
      onRefreshCatalog={() => {}}
      onSelectLane={() => {}}
      onSaveLane={onSaveLane}
      onResetLanes={() => {}}
      onSavePadLabels={onSavePadLabels}
      onSaveStartup={() => {}}
    />,
  );

  await page.getByRole("button", { name: "Edit Daily · Normal" }).click();
  const nameInput = page.getByRole("textbox", { name: "Profile name" });
  await expect.element(nameInput).toBeVisible();
  await userEvent.fill(nameInput, "Quick Chat");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  expect(onSaveLane).toHaveBeenCalledWith("daily-normal", {
    model: "anthropic/claude-opus-5-5",
    effort: "medium",
    displayName: "Quick Chat",
    preserveModels: true,
  });

  await page.getByRole("button", { name: "Rename pad axes" }).click();
  await userEvent.fill(page.getByRole("textbox", { name: "Left column" }), "Fast");
  await userEvent.fill(page.getByRole("textbox", { name: "Right column" }), "Deep");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  expect(onSavePadLabels).toHaveBeenCalledWith({
    labels: { daily: "Fast", geeky: "Deep" },
  });
});

it("displays custom profile and pad axis names and resets axes to defaults", async () => {
  const onSaveLane = vi.fn();
  const onSavePadLabels = vi.fn();

  await using _screen = await render(
    <ModelRoutingSection
      routing={{
        ...baseRouting,
        modelPad: { labels: { daily: "Fast", geeky: "Deep", normal: "Light", heavy: "Max" } },
        resolvedProfiles: {
          ...baseRouting.resolvedProfiles!,
          "daily-normal": {
            ...baseRouting.resolvedProfiles!["daily-normal"]!,
            displayName: "Quick Chat",
          },
        },
      }}
      refreshing={false}
      saving={false}
      onRefreshCatalog={() => {}}
      onSelectLane={() => {}}
      onSaveLane={onSaveLane}
      onResetLanes={() => {}}
      onSavePadLabels={onSavePadLabels}
      onSaveStartup={() => {}}
    />,
  );

  await expect.element(page.getByText("Quick Chat").first()).toBeVisible();
  await expect.element(page.getByText("Deep · Max").first()).toBeVisible();
  await expect.element(page.getByText("Fast", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edit Quick Chat" }).click();
  const nameInput = page.getByRole("textbox", { name: "Profile name" });
  await userEvent.clear(nameInput);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  expect(onSaveLane).toHaveBeenCalledWith("daily-normal", {
    model: "anthropic/claude-opus-5-5",
    effort: "medium",
    displayName: null,
    preserveModels: true,
  });

  await page.getByRole("button", { name: "Rename pad axes" }).click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  expect(onSavePadLabels).toHaveBeenCalledWith(null);
});
