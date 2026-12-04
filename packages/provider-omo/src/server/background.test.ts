import { describe, expect, it } from "vite-plus/test";
import { pendingWork } from "./background.ts";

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

  it("is empty when OmO waits on nothing", () => {
    expect(pendingWork({ waitingOn: { children: 0, background: [], human: [] } })).toEqual([]);
  });
});
