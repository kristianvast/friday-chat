import { describe, expect, it } from "vite-plus/test";

import {
  buildThreadActionMenuItems,
  canContinueThreadInTerminal,
  formatOmoTerminalResumeCommand,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it.each([
    ["while the thread is running", { isRunning: true }],
    ["before any run has completed", { hasCompletedRun: false }],
  ])("omits mark unread %s", (_, overrides) => {
    const items = buildThreadActionMenuItems({ ...baseState, ...overrides });
    expect(items.map((item) => item.id)).not.toContain("mark-unread");
  });

  it("disables only rename where no inline title editor exists", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canRename: false });
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(["rename"]);
  });

  it("shows Continue in terminal only when enabled and disables it while running", () => {
    const hidden = buildThreadActionMenuItems(baseState);
    expect(hidden.map((item) => item.id)).not.toContain("continue-in-terminal");

    const enabled = buildThreadActionMenuItems({
      ...baseState,
      canContinueInTerminal: true,
    });
    expect(enabled.find((item) => item.id === "continue-in-terminal")).toMatchObject({
      label: "Continue in terminal",
      disabled: false,
    });

    const running = buildThreadActionMenuItems({
      ...baseState,
      canContinueInTerminal: true,
      isRunning: true,
    });
    expect(running.find((item) => item.id === "continue-in-terminal")?.disabled).toBe(true);
  });

  it("allows Continue in terminal only for OmO threads with a native session file", () => {
    expect(
      canContinueThreadInTerminal({
        activeNativeThreadRef: { driver: "omo", nativeId: "/tmp/s.jsonl" },
      }),
    ).toBe(true);
    expect(
      canContinueThreadInTerminal({
        activeNativeThreadRef: { driver: "omo", nativeId: "   " },
      }),
    ).toBe(false);
    expect(
      canContinueThreadInTerminal({
        activeNativeThreadRef: { driver: "codex", nativeId: "thread-1" },
      }),
    ).toBe(false);
    expect(canContinueThreadInTerminal({ activeNativeThreadRef: null })).toBe(false);
    expect(canContinueThreadInTerminal({})).toBe(false);
  });

  it("formats the OmO terminal resume command with safe single-quote escaping", () => {
    expect(formatOmoTerminalResumeCommand("/tmp/my repo", "/tmp/sessions/a.jsonl")).toBe(
      "cd '/tmp/my repo' && omo --session '/tmp/sessions/a.jsonl'",
    );
    expect(formatOmoTerminalResumeCommand("/tmp/it's", "/tmp/s'1.jsonl")).toBe(
      "cd '/tmp/it'\\''s' && omo --session '/tmp/s'\\''1.jsonl'",
    );
  });
});
