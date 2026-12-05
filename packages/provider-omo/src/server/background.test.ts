import { describe, expect, it } from "vite-plus/test";
import { pendingWork, wakeNotification } from "./background.ts";

describe("omo waiting work", () => {
  it("lists monitors, shells and sub-agents OmO will wake for, but not its own deliveries", () => {
    expect(
      pendingWork({
        waitingOn: {
          children: 2,
          human: [],
          background: [
            {
              source: "terminal-monitors",
              activeCount: 1,
              items: [{ id: "mon_1", label: "build watch", startedAt: "2026-12-04T11:36:27Z" }],
            },
            { source: "terminal-background-sessions", activeCount: 1 },
            { source: "delivery:senpi.todo-owed:abc", activeCount: 1 },
          ],
        },
      }),
    ).toEqual([
      {
        taskId: "terminal-monitors:mon_1",
        kind: "monitor",
        description: "build watch",
        awaited: true,
      },
      {
        taskId: "terminal-background-sessions:0",
        kind: "command",
        description: "Background shell",
        command: "Background shell",
        awaited: true,
      },
      { taskId: "children", kind: "background_task", description: "2 sub-agents", awaited: true },
    ]);
  });

  it("lists a reported child under its task id, so it counts once with its card", () => {
    const tasks = new Map([
      ["t_done", { title: "old review", running: false }],
      ["t_1", { title: "question review step", running: true }],
    ]);
    expect(pendingWork({ waitingOn: { children: 2, background: [] } }, tasks)).toEqual([
      { taskId: "t_1", kind: "subagent", description: "question review step", awaited: true },
      { taskId: "t_done", kind: "subagent", description: "old review", awaited: true },
    ]);
    expect(pendingWork({ waitingOn: { children: 1, background: [] } }, tasks)).toEqual([
      { taskId: "t_1", kind: "subagent", description: "question review step", awaited: true },
    ]);
  });

  it("is empty when OmO waits on nothing", () => {
    expect(pendingWork({ waitingOn: { children: 0, background: [], human: [] } })).toEqual([]);
  });
});

describe("omo wake messages", () => {
  const wake = (customType: string, content: string, details: unknown = {}) =>
    wakeNotification({ role: "custom", customType, content, details });

  it("names the monitor that woke OmO and whether its command succeeded", () => {
    const content =
      "<system-reminder>Monitor event(bundle build): BUILD_DONE\nwatcher completed (exit code 0)</system-reminder>";
    expect(
      wake("senpi-monitor:notification", content, {
        monitors: [{ id: "bash_26", description: "bundle build" }],
      }),
    ).toEqual({
      source: { kind: "monitor" },
      outcome: "completed",
      summary: 'Monitor "bundle build" finished',
      detail: "Monitor event(bundle build): BUILD_DONE\nwatcher completed (exit code 0)",
    });
    expect(
      wake("senpi-monitor:notification", "Monitor event(ci): line", {
        monitors: [{ description: "ci" }],
      })?.summary,
    ).toBe('Monitor "ci" reported new output');
  });

  it("reports failed background shells, code cells and sub-agents", () => {
    expect(
      wake(
        "senpi-terminal:notification",
        "<system-reminder>Background terminal session bash_3 finished: killed (exit code 1).</system-reminder>",
      ),
    ).toMatchObject({ outcome: "failed", summary: 'Command "bash_3" failed (exit 1)' });
    expect(
      wake("senpi-codemode:notification", "Detached eval cell toolu_1 (py) failed.\nTimeout"),
    ).toMatchObject({ outcome: "failed", summary: "Background code cell failed" });
    expect(
      wake("omo-senpi:wake", "task done", {
        producerDetails: [
          {
            customType: "senpi-task.completion",
            details: [{ task_id: "st_1", description: "Fix login", status: "completed" }],
          },
        ],
      }),
    ).toMatchObject({ source: { kind: "subagent" }, summary: 'Subagent "Fix login" finished' });
  });

  it("ignores context OmO adds that did not wake it", () => {
    expect(wake("environment-context", "<environment_context/>")).toBeUndefined();
    expect(wakeNotification({ role: "user", content: "hi" })).toBeUndefined();
  });
});
