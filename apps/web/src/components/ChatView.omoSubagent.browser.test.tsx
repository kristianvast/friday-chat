import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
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

it("opens an OmO subagent in the sidebar with a working composer that messages the subagent thread", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1400, 900);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };

  const omoId = ProviderInstanceId.make("omo");
  const omoModelSelection = { instanceId: omoId, model: "default" };
  const omoProvider = {
    instanceId: omoId,
    driver: ProviderDriverKind.make("omo"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-03-17T19:12:28.000Z",
    supportsInteractiveSubagents: true,
    supportsStoppingNativeSubagents: true,
    models: [{ slug: "default", name: "Default", isCustom: false, capabilities: null }],
  };

  const parent = {
    ...threadWithHistory("omo-parent", 1),
    modelSelection: omoModelSelection,
  };
  const subagent = {
    ...threadWithHistory("omo-child", 1),
    modelSelection: omoModelSelection,
    providerSubagentOf: parent.id,
    olderSettled: true as const,
  };

  using _environment = installFakeEnvironment([parent, subagent], {
    providers: [omoProvider],
    acceptCommands: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  const parentRef = scopeThreadRef(ENVIRONMENT_ID, parent.id);
  useRightPanelStore.getState().openThread(parentRef, subagent.id);

  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });

  const pane = screen.getByTestId("side-thread-pane");
  await expect.element(pane.getByText("Runs on its own")).not.toBeInTheDocument();

  const editor = pane.getByRole("textbox", { name: `Message ${subagent.title}`, exact: true });
  await expect.element(editor).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("Focus on the CSS fix{Enter}");

  await expect
    .poll(() =>
      dispatchedCommands().some(
        (command) =>
          command.type === "message.dispatch" &&
          command.threadId === subagent.id &&
          command.text === "Focus on the CSS fix",
      ),
    )
    .toBe(true);
});
