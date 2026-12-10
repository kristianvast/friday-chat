import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { RelayAgentActivityAggregateState } from "@t3tools/contracts/relay";
import { Fragment } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

// Load expo-widgets' real decorator at runtime without pulling its uncompiled TS into tsgo.
const decoratorModulePath: string = "../../node_modules/expo-widgets/bundle/decorator";
const { decorateInteractiveTargets } = (await import(decoratorModulePath)) as {
  decorateInteractiveTargets: (node: unknown) => unknown;
};

const nativeMocks = vi.hoisted(() => ({
  expoWidgets: true,
  updateSnapshot: vi.fn(),
  schedule: vi.fn(),
  fallbackUpdateSnapshot: vi.fn(),
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: (name: string) => {
    if (name === "ExpoWidgets") return nativeMocks.expoWidgets ? {} : null;
    if (name === "T3WidgetExpiry") {
      return {
        updateSnapshot: nativeMocks.updateSnapshot,
        schedule: nativeMocks.schedule,
      };
    }
    return null;
  },
}));

const materialLight = {
  surface: "#FFFFFF",
  onSurface: "#111111",
  onSurfaceVariant: "#666666",
  surfaceVariant: "#EEEEEE",
  error: "#B3261E",
};
const materialDark = {
  surface: "#1C1C1E",
  onSurface: "#F5F5F7",
  onSurfaceVariant: "#A1A1A6",
  surfaceVariant: "#2C2C2E",
  error: "#F2B8B5",
};

vi.mock("@expo/ui/jetpack-compose", () => {
  // Mirror @expo/ui/jetpack-compose function wrappers so tests catch key-dropping
  // bugs in expo-widgets' normalizeWidgetTree + decorateInteractiveTargets pipeline.
  const makeComposeComponent = (viewName: string) => {
    const NativeView = (props: Record<string, unknown> = {}) => ({
      type: viewName,
      props,
    });
    return function ComposeWrapper(props: Record<string, unknown>) {
      return { type: NativeView, key: null, props };
    };
  };
  return {
    Box: makeComposeComponent("BoxView"),
    Button: makeComposeComponent("Button"),
    Column: makeComposeComponent("ColumnView"),
    Image: makeComposeComponent("ImageView"),
    Row: makeComposeComponent("RowView"),
    Spacer: makeComposeComponent("SpacerView"),
    Text: makeComposeComponent("TextView"),
    getMaterialColors: ({ scheme }: { scheme?: "light" | "dark" } = {}) =>
      scheme === "dark" ? materialDark : materialLight,
  };
});

vi.mock("@expo/ui/jetpack-compose/modifiers", () => {
  const modifier = (...args: unknown[]) => args;
  return {
    background: modifier,
    cornerRadius: modifier,
    fillMaxHeight: modifier,
    fillMaxSize: modifier,
    fillMaxWidth: modifier,
    height: modifier,
    padding: modifier,
    paddingAll: modifier,
    size: modifier,
    width: modifier,
  };
});

vi.mock("expo-widgets", () => ({
  createWidget: (_name: string, layout: unknown) =>
    Object.assign(layout as object, {
      updateSnapshot: nativeMocks.fallbackUpdateSnapshot,
    }),
}));

import { AgentActivityWidget } from "./AgentActivityWidget.android";
import { SubscriptionUsage } from "./SubscriptionUsage.android";
import { TodayWidget } from "./TodayWidget.android";
import { publishAgentActivityWidget } from "./publishAgentActivityWidget.android";
import { publishSubscriptionUsage } from "./publishSubscriptionUsage.android";
import { publishTodayWidget } from "./publishTodayWidget.android";

const env = (colorScheme: "light" | "dark", width: number, height: number) => ({
  colorScheme,
  width,
  height,
  configuration: undefined,
});

// Mirrors expo-widgets/bundle/index.ts normalizeWidgetTree + decorateInteractiveTargets.
function normalizeAndDecorate(node: unknown): unknown {
  const normalize = (current: unknown): unknown => {
    let curr = current;
    while (
      curr &&
      typeof curr === "object" &&
      "type" in curr &&
      "props" in curr &&
      typeof (curr as { type: unknown }).type === "function"
    ) {
      const el = curr as { type: (props: unknown) => unknown; props: unknown };
      const rendered = el.type(el.props);
      curr = Array.isArray(rendered)
        ? { type: "react.fragment", key: null, props: { children: rendered } }
        : rendered;
    }
    if (Array.isArray(curr)) {
      return curr.flat(Infinity).map(normalize);
    }
    if (curr && typeof curr === "object" && "type" in curr && "props" in curr) {
      const el = curr as { type: unknown; key?: string | null; props: Record<string, unknown> };
      const type = el.type === Fragment ? "react.fragment" : el.type;
      const props = { ...el.props };
      if ("children" in props) {
        props.children = normalize(props.children);
      }
      return { ...el, type, props };
    }
    return curr;
  };
  return decorateInteractiveTargets(normalize(node));
}

function collectButtonTargets(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) collectButtonTargets(item, out);
    return out;
  }
  const el = node as { type?: unknown; props?: { target?: unknown; children?: unknown } };
  if (el.type === "Button" && typeof el.props?.target === "string") {
    out.push(el.props.target);
  }
  if (el.props && "children" in el.props) collectButtonTargets(el.props.children, out);
  return out;
}

type RelayRow = RelayAgentActivityAggregateState["activities"][number];

function row(overrides: Partial<RelayRow>): RelayRow {
  return {
    environmentId: "env-1" as EnvironmentId,
    threadId: "thread-1" as ThreadId,
    projectTitle: "friday",
    threadTitle: "Ship Android widgets",
    modelTitle: "GPT-5.5",
    phase: "running",
    status: "Working",
    updatedAt: "2026-12-10T10:00:00.000Z",
    deepLink: "/threads/env-1/thread-1",
    ...overrides,
  };
}

describe("Android widgets", () => {
  beforeEach(() => {
    nativeMocks.expoWidgets = true;
    nativeMocks.updateSnapshot.mockClear();
    nativeMocks.schedule.mockClear();
    nativeMocks.fallbackUpdateSnapshot.mockClear();
  });

  it("AgentActivityWidget prioritizes attention rows, handles stale timeout, and decorates thread deep-link target", () => {
    const tree = normalizeAndDecorate(
      AgentActivityWidget(
        {
          title: "Friday",
          subtitle: "Agent work in progress",
          activeCount: 2,
          updatedAt: "2026-12-10T10:00:00.000Z",
          activities: [
            row({
              threadId: "t-run" as ThreadId,
              phase: "running",
              status: "Working",
              deepLink: "/threads/e/run",
            }),
            row({
              threadId: "t-wait" as ThreadId,
              phase: "waiting_for_approval",
              status: "Approval",
              deepLink: "/threads/e/wait",
            }),
          ],
        },
        env("dark", 300, 150),
      ),
    );

    expect(collectButtonTargets(tree)).toEqual(["__expo_widgets_target_0_link:threads/e/wait"]);
    expect(JSON.stringify(tree)).toContain("1 needs attention");

    const staleTree = normalizeAndDecorate(
      AgentActivityWidget(
        {
          title: "Friday",
          subtitle: "Agent work in progress",
          activeCount: 1,
          updatedAt: "2026-12-10T10:00:00.000Z",
          staleAt: 1,
          activities: [row({ phase: "running", status: "Working" })],
        },
        env("light", 150, 130),
      ),
    );

    expect(JSON.stringify(staleTree)).toContain("Out of date");
    expect(collectButtonTargets(staleTree)).toEqual([
      "__expo_widgets_target_0_link:threads/env-1/thread-1",
    ]);

    const emptyTree = normalizeAndDecorate(AgentActivityWidget(undefined, env("dark", 250, 140)));
    expect(collectButtonTargets(emptyTree)).toEqual(["__expo_widgets_target_0_link:"]);
    expect(JSON.stringify(emptyTree)).toContain("Open Friday to load agent activity");
  });

  it("TodayWidget decorates context and ask button targets on wide size and only context on compact size", () => {
    const wideTree = normalizeAndDecorate(
      TodayWidget(
        {
          state: "items",
          items: [
            { id: "1", text: "Review Android widgets", done: false },
            { id: "2", text: "Ship preview build", done: true },
          ],
        },
        env("dark", 300, 150),
      ),
    );

    expect(collectButtonTargets(wideTree)).toEqual([
      "__expo_widgets_target_0_link:context?tab=today",
      "__expo_widgets_target_1_link:ask",
      "__expo_widgets_target_2_link:context?tab=today",
    ]);
    expect(JSON.stringify(wideTree)).toContain("t3_widget_circle_outline");
    expect(JSON.stringify(wideTree)).toContain("t3_widget_check_circle");
    expect(JSON.stringify(wideTree)).toContain("t3_widget_chat_bubble");
    expect(JSON.stringify(wideTree)).toContain("lineThrough");

    const compactTree = normalizeAndDecorate(
      TodayWidget({ state: "signedOut", items: [] }, env("light", 150, 150)),
    );

    expect(collectButtonTargets(compactTree)).toEqual([
      "__expo_widgets_target_0_link:context?tab=today",
    ]);
    expect(JSON.stringify(compactTree)).toContain("Sign in to Friday to see your Today list.");
  });

  it("SubscriptionUsage decorates a deep-link target for both populated and cold-start props", () => {
    const populated = normalizeAndDecorate(
      SubscriptionUsage(
        {
          checkedAt: 1765360800000,
          url: "friday-preview://settings/usage?tab=limits",
          providers: [],
        },
        env("dark", 300, 180),
      ),
    );
    expect(collectButtonTargets(populated)).toEqual([
      "__expo_widgets_target_0_link:friday-preview://settings/usage?tab=limits",
    ]);

    const coldStart = normalizeAndDecorate(
      SubscriptionUsage({} as Parameters<typeof SubscriptionUsage>[0], env("light", 300, 180)),
    );
    expect(collectButtonTargets(coldStart)).toEqual([
      "__expo_widgets_target_0_link:settings/usage?tab=limits",
    ]);
  });

  it("Android publishers update snapshots and expiry alarms through T3WidgetExpiry", async () => {
    await publishTodayWidget({
      kind: "items",
      items: [{ id: "1", text: "Ship widgets", done: false }],
    });
    expect(nativeMocks.updateSnapshot).toHaveBeenCalledWith(
      "TodayWidget",
      expect.stringContaining('"state":"items"'),
    );

    await publishAgentActivityWidget({
      kind: "snapshot",
      aggregate: {
        title: "Friday",
        subtitle: "Working",
        activeCount: 1,
        updatedAt: "2026-12-10T10:00:00.000Z",
        activities: [row({ phase: "running", status: "Working" })],
      },
    });
    expect(nativeMocks.updateSnapshot).toHaveBeenCalledWith(
      "AgentActivity",
      expect.stringContaining('"staleAt":'),
    );
    expect(nativeMocks.schedule).toHaveBeenCalledWith("AgentActivity", [expect.any(Number)]);

    await publishSubscriptionUsage({
      checkedAt: 1000,
      url: "friday://settings/usage?tab=limits",
      providers: [{ name: "Codex", detail: "", windows: [], expiresAt: 2000, totalWindows: 0 }],
    });
    expect(nativeMocks.updateSnapshot).toHaveBeenCalledWith(
      "SubscriptionUsage",
      expect.stringContaining("friday://settings/usage?tab=limits"),
    );
    expect(nativeMocks.schedule).toHaveBeenCalledWith("SubscriptionUsage", [2000]);
  });
});
