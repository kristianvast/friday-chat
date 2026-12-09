import {
  DEFAULT_CLIENT_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
} from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, fakeTimers, render } from "../../../test/render";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { fridayApi } from "../../lib/fridayApi";
import { MODEL_PICKER_MEMORY_STORAGE_KEY } from "../../modelPickerMemory";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";

it("keeps each registry image when adding a model from another ACP agent", async () => {
  const icons = [
    "https://cdn.agentclientprotocol.com/registry/icons/picker-explicit.svg",
    "https://cdn.agentclientprotocol.com/registry/v1/latest/picker-by-id.svg",
  ];
  const cache = await caches.open("t3-acp-registry-icons-v1");
  await using _cachedIcons = {
    async [Symbol.asyncDispose]() {
      await Promise.all(icons.map((url) => cache.delete(url)));
    },
  };
  for (const [index, url] of icons.entries()) {
    await cache.put(
      url,
      new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${11 + index * 6}" height="10"><path d="M0 0h10v10H0z"/></svg>`,
        { headers: { "content-type": "image/svg+xml" } },
      ),
    );
  }
  const entries = deriveProviderInstanceEntries(
    ["First", "Second"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: `${name} agent`,
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  ).map((entry, index) => ({
    ...entry,
    ...(index === 0 ? { acpRegistryIconUrl: icons[0] } : { acpRegistryAgentId: "picker-by-id" }),
  }));
  const first = { instanceId: entries[0]!.instanceId, model: "first" };
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

  function Picker() {
    const [selection, setSelection] = useState<ReadonlyArray<ModelSelection>>([first]);
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={first.instanceId}
        model={first.model}
        {...(selection.length > 1 ? { selectedModels: selection } : {})}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        onToggleModel={(instanceId, model) => setSelection([...selection, { instanceId, model }])}
        onInstanceModelChange={(instanceId, model) => setSelection([{ instanceId, model }])}
      />
    );
  }

  await using screen = await render(<Picker />);
  const imageWidths = () =>
    Array.from(
      screen.container.querySelectorAll<HTMLImageElement>("[data-chat-provider-model-picker] img"),
      (image) => image.naturalWidth,
    );
  await vi.waitFor(() => expect(imageWidths()).toEqual([11]));
  await screen.getByRole("button", { name: "First model", exact: true }).click();
  await page.getByRole("button", { name: "Second agent", exact: true }).click();
  await userEvent.keyboard("{Shift>}");
  try {
    await page.getByRole("option", { name: /Second model/ }).click();
  } finally {
    await userEvent.keyboard("{/Shift}");
  }
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(imageWidths()).toEqual([11, 17]));
});

it("drives a docked picker's model and effort from the keyboard", async () => {
  const instanceId = ProviderInstanceId.make("codex");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map([
    [
      instanceId,
      [
        { slug: "original", name: "Original model" },
        { slug: "second", name: "Second model" },
        { slug: "plain", name: "Plain model" },
      ],
    ],
  ]);
  // The last level starts selected; "plain" has no effort to pick.
  const levels: Record<string, ReadonlyArray<string>> = {
    original: ["Low", "High"],
    second: ["Medium"],
    plain: [],
  };

  function Picker() {
    const [model, setModel] = useState("original");
    const [picked, setPicked] = useState<string | null>(null);
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(_, selected) => {
          setModel(selected);
          setPicked(null);
        }}
        effortColumn={(levels[model] ?? []).map((level, index, all) => (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={picked === null ? index === all.length - 1 : picked === level}
            data-effort-row
            data-effort-level
            onClick={() => setPicked(level)}
          >
            {level}
          </button>
        ))}
      />
    );
  }

  await using screen = await render(<Picker />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toHaveFocus();
  // Left and Right step the effort while the search keeps focus.
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("radio", { name: "Low" })).toBeChecked();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("radio", { name: "High" })).toBeChecked();
  await expect.element(search).toHaveFocus();

  // Enter picks the searched model and moves to its levels; typing there returns to the search.
  const second = page.getByRole("option", { name: /Second model/ });
  await userEvent.keyboard("s");
  await expect.element(second).toHaveAttribute("data-highlighted");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("e");
  await expect.element(search).toHaveFocus();
  await expect.element(search).toHaveValue("se");
  await expect.element(second).toHaveAttribute("data-highlighted");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(search).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("option", { name: /Plain model/ }).click();
  await second.click();
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("lists a model reported twice by one provider once, with contiguous jump shortcuts", async () => {
  const instanceId = ProviderInstanceId.make("claude");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map([
    [
      instanceId,
      ["a", "b", "c", "c", "d", "d"].map((slug) => ({
        slug,
        name: `Model ${slug.toUpperCase()}`,
      })),
    ],
  ]);
  const keybindings = compileResolvedKeybindingsConfig(
    ([1, 2, 3, 4, 5, 6] as const).map((index) => ({
      key: `mod+${index}`,
      command: `modelPicker.jump.${index}` as const,
      when: "modelPickerOpen",
    })),
  );

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={instanceId}
      model="a"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={options}
      keybindings={keybindings}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("option", { name: /Model A/ })).toBeVisible();
  await vi.waitFor(() =>
    expect(
      page
        .getByRole("option")
        .elements()
        .map((row) => [
          row.textContent?.match(/Model [A-Z]/)?.[0],
          row.querySelector("kbd")?.textContent?.slice(-1),
        ]),
    ).toEqual([
      ["Model A", "1"],
      ["Model B", "2"],
      ["Model C", "3"],
      ["Model D", "4"],
    ]),
  );
});

it("opens on the active provider when every favorite belongs to a disabled provider", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: name === "Codex",
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex, claude] = entries;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [{ provider: claude!.instanceId, model: "claude" }],
  });
  using _settings = {
    [Symbol.dispose]: () => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS),
  };

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("option", { name: /Codex model/ })).toBeVisible();
});

it("keeps the touch keyboard down while choosing a provider", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex] = entries;
  const matchMedia = window.matchMedia.bind(window);
  using _touch = vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query === "(pointer: coarse)"
      ? ({
          matches: true,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as MediaQueryList)
      : matchMedia(query),
  );

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  const popup = search.element().closest('[data-slot="popover-popup"]');
  await vi.waitFor(() => expect(document.activeElement).toBe(popup));

  await page.getByRole("button", { name: /^Claude/ }).click();
  await expect.element(page.getByRole("option", { name: /Claude model/ })).toBeVisible();
  await expect.element(search).not.toHaveFocus();
});

it("opens the next provider's tooltip at once while moving down the picker sidebar", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex] = entries;
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const first = page.getByRole("button", { name: "Codex", exact: true });
  const second = page.getByRole("button", { name: "Claude", exact: true });
  await expect.element(second).toBeVisible();
  using _timers = fakeTimers();
  await userEvent.hover(first);
  await act(() => vi.advanceTimersByTime(600));
  expect(first.element()).toHaveAttribute("data-popup-open");
  await userEvent.hover(second);
  await act(() => vi.advanceTimersByTime(1));
  expect(second.element()).toHaveAttribute("data-popup-open");
});

it("remembers profile vs specific model and provider tab per session and project across reopens", async () => {
  window.localStorage.removeItem(MODEL_PICKER_MEMORY_STORAGE_KEY);
  const routingSpy = vi.spyOn(fridayApi, "getModelRouting").mockResolvedValue({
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
  });
  using _cleanup = {
    [Symbol.dispose]() {
      routingSpy.mockRestore();
      window.localStorage.removeItem(MODEL_PICKER_MEMORY_STORAGE_KEY);
    },
  };

  const omoId = ProviderInstanceId.make("omo");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: omoId,
      driver: ProviderDriverKind.make("omo"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      subProviders: [{ name: "anthropic" }, { name: "openai" }],
      models: [
        {
          slug: "anthropic/claude-opus-5-5",
          name: "Claude Opus 5.5",
          subProvider: "anthropic",
          isCustom: false,
          capabilities: {},
        },
        {
          slug: "openai/gpt-6.2-astra",
          name: "GPT-6.2 Astra",
          subProvider: "openai",
          isCustom: false,
          capabilities: {},
        },
      ],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

  function ScopedPicker() {
    const [scope, setScope] = useState({ projectKey: "env:proj-a", sessionKey: "env:s1" });
    return (
      <div>
        <button
          type="button"
          onClick={() => setScope({ projectKey: "env:proj-a", sessionKey: "env:s1" })}
        >
          Scope A1
        </button>
        <button
          type="button"
          onClick={() => setScope({ projectKey: "env:proj-a", sessionKey: "env:s3" })}
        >
          Scope A3
        </button>
        <button
          type="button"
          onClick={() => setScope({ projectKey: "env:proj-b", sessionKey: "env:s2" })}
        >
          Scope B2
        </button>
        <ProviderModelPicker
          environmentId={null}
          activeInstanceId={omoId}
          model="anthropic/claude-opus-5-5"
          currentEffort="medium"
          isComposerOwned
          pickerScope={scope}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={options}
          onLanePick={() => {}}
          onInstanceModelChange={() => {}}
        />
      </div>
    );
  }

  await using screen = await render(<ScopedPicker />);
  const trigger = screen.container.querySelector<HTMLButtonElement>(
    "[data-chat-provider-model-picker]",
  )!;

  await userEvent.click(trigger);
  await page.getByRole("button", { name: /^Anthropic/ }).click();
  await expect.element(page.getByRole("option", { name: /Claude Opus 5\.5/ })).toBeVisible();
  await expect
    .element(page.getByRole("option", { name: /GPT-6\.2 Astra/ }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");

  await screen.getByRole("button", { name: "Scope B2" }).click();
  await userEvent.click(trigger);
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect.element(page.getByRole("group", { name: "Switch profile" })).toBeVisible();
  await userEvent.keyboard("{Escape}");

  await screen.getByRole("button", { name: "Scope A1" }).click();
  await userEvent.click(trigger);
  await expect
    .element(page.getByRole("button", { name: /^Anthropic/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect
    .element(page.getByRole("option", { name: /GPT-6\.2 Astra/ }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");

  await screen.getByRole("button", { name: "Scope A3" }).click();
  await userEvent.click(trigger);
  await expect
    .element(page.getByRole("button", { name: /^Anthropic/ }))
    .toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{Escape}");

  await screen.getByRole("button", { name: "Scope B2" }).click();
  await userEvent.click(trigger);
  await expect.element(page.getByRole("group", { name: "Switch profile" })).toBeVisible();
});

it("keeps profile name out of closed chat trigger, shows custom names when opened, and opens profile settings", async () => {
  window.localStorage.removeItem(MODEL_PICKER_MEMORY_STORAGE_KEY);
  const routingSpy = vi.spyOn(fridayApi, "getModelRouting").mockResolvedValue({
    activeProfile: "daily-normal",
    modelPad: {
      labels: {
        daily: "Fast",
        geeky: "Deep",
        normal: "Light",
        heavy: "Max",
      },
    },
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
        displayName: "Quick Chat",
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
        displayName: "Deep Focus",
      },
    },
  });
  using _cleanup = {
    [Symbol.dispose]() {
      routingSpy.mockRestore();
      window.localStorage.removeItem(MODEL_PICKER_MEMORY_STORAGE_KEY);
    },
  };

  const omoId = ProviderInstanceId.make("omo");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: omoId,
      driver: ProviderDriverKind.make("omo"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      subProviders: [{ name: "anthropic" }, { name: "openai" }],
      models: [
        {
          slug: "anthropic/claude-opus-5-5",
          name: "Claude Opus 5.5",
          subProvider: "anthropic",
          isCustom: false,
          capabilities: {},
        },
        {
          slug: "openai/gpt-6.2-astra",
          name: "GPT-6.2 Astra",
          subProvider: "openai",
          isCustom: false,
          capabilities: {},
        },
      ],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));
  const openSettings = vi.fn();

  function ProfilePicker() {
    const [model, setModel] = useState("anthropic/claude-opus-5-5");
    const [effort, setEffort] = useState("medium");
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={omoId}
        model={model}
        currentEffort={effort}
        isComposerOwned
        pickerScope={{ projectKey: "env:p", sessionKey: "env:t" }}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        onOpenProfileSettings={openSettings}
        onLanePick={(_instanceId, nextModel, nextEffort) => {
          setModel(nextModel);
          setEffort(nextEffort);
        }}
        onInstanceModelChange={(_instanceId, nextModel) => setModel(nextModel)}
      />
    );
  }

  await using screen = await render(<ProfilePicker />);
  const trigger = screen.container.querySelector<HTMLButtonElement>(
    "[data-chat-provider-model-picker]",
  )!;

  expect(trigger.querySelector("[data-chat-provider-model-picker-profile]")).toBeNull();
  expect(trigger.textContent).not.toContain("Quick Chat");
  expect(trigger.textContent).not.toContain("Daily Normal");

  await userEvent.click(trigger);
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect.element(page.getByRole("button", { name: "Quick Chat", exact: true })).toBeVisible();
  await expect.element(page.getByText("Fast", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Deep", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Deep Focus", exact: true }).click();

  expect(trigger.querySelector("[data-chat-provider-model-picker-profile]")).toBeNull();
  expect(trigger.textContent).not.toContain("Deep Focus");

  await userEvent.click(trigger);
  await expect.element(page.getByRole("group", { name: "Switch profile" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Deep Focus", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Profile settings" }).click();
  expect(openSettings).toHaveBeenCalledTimes(1);

  // Typing on the profiles switches to the model list and searches it.
  await userEvent.click(trigger);
  await expect.element(page.getByRole("group", { name: "Switch profile" })).toBeVisible();
  await userEvent.keyboard("g");
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toHaveFocus();
  await expect.element(search).toHaveValue("g");
});
