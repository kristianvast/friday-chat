import { createMemoryHistory } from "@tanstack/react-router";
import { ProviderDriverKind, ProviderInstanceId, ProviderThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { createModelCapabilities } from "@t3tools/shared/model";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it("compacts an OmO thread from the context meter and folds effort into the model button", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };

  const omoId = ProviderInstanceId.make("omo");
  const omoDriver = ProviderDriverKind.make("omo");
  const omoProvider = {
    instanceId: omoId,
    driver: omoDriver,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-03-17T19:12:28.000Z",
    slashCommands: [{ name: "compact" }],
    models: [
      {
        slug: "google/gemini-4-neon",
        name: "Gemini 4 Neon",
        isCustom: false,
        capabilities: createModelCapabilities({
          optionDescriptors: [
            {
              id: "thinking",
              label: "Reasoning",
              type: "select",
              role: "reasoning",
              currentValue: "medium",
              options: [
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
            },
          ],
        }),
      },
    ],
  };

  const base = threadWithHistory("thread-omo-compact", 2, {
    instanceId: omoId,
    model: "google/gemini-4-neon",
  });
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const thread = {
    ...base,
    providerThreads: [
      {
        id: ProviderThreadId.make("provider-thread-omo"),
        driver: omoDriver,
        providerInstanceId: omoId,
        providerSessionId: null,
        appThreadId: base.id,
        ownerNodeId: null,
        nativeThreadRef: {
          driver: omoDriver,
          nativeId: "/tmp/omo.jsonl",
          strength: "strong" as const,
        },
        nativeConversationHeadRef: null,
        status: "idle" as const,
        firstRunOrdinal: 1,
        lastRunOrdinal: 2,
        handoffIds: [],
        forkedFrom: null,
        pendingBackgroundTasks: [],
        contextUsage: { usedTokens: 120_000, maxTokens: 1_000_000 },
        nativeMetadata: null,
        goal: null,
        createdAt: at,
        updatedAt: at,
      },
    ],
  };

  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [omoProvider],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    effortDisplay: "label",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 1 for ${thread.id}.`)).toBeVisible();

  await expect
    .element(page.getByRole("button", { name: /^Reasoning effort/ }))
    .not.toBeInTheDocument();
  const modelButton = page.getByRole("button", { name: /Gemini 4 Neon/ });
  await expect.element(modelButton).toBeVisible();
  await expect.element(modelButton.getByText("Medium")).toBeVisible();

  await page.getByRole("button", { name: /^Context:/ }).click();
  const compactButton = page.getByRole("button", { name: "Compact context" });
  await expect.element(compactButton).toBeVisible();
  await expect.element(compactButton).toBeEnabled();
  await compactButton.click();

  await expect.element(compactButton).not.toBeInTheDocument();
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().some(
        (command) => command.type === "message.dispatch" && command.text === "/compact",
      ),
    ).toBe(true),
  );
});
