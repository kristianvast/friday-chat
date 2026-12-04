import type { OrchestrationV2PendingBackgroundTask } from "@t3tools/contracts";
import { record, string } from "./rpc.ts";

const SOURCES: Record<string, { kind: "monitor" | "command" | "background_task"; label: string }> =
  {
    "terminal-monitors": { kind: "monitor", label: "Monitor" },
    "terminal-background-sessions": { kind: "command", label: "Background shell" },
    "senpi-codemode": { kind: "background_task", label: "Background code cell" },
  };

// OmO resumes by itself when any of this ends, so each row is awaited.
export function pendingWork(lifecycle: unknown): OrchestrationV2PendingBackgroundTask[] {
  const waiting = record(record(lifecycle).waitingOn);
  const rows: OrchestrationV2PendingBackgroundTask[] = [];
  for (const group of Array.isArray(waiting.background) ? waiting.background.map(record) : []) {
    const source = string(group.source);
    if (!source || source.startsWith("delivery:")) continue;
    const { kind, label } = SOURCES[source] ?? { kind: "background_task", label: source };
    const items = Array.isArray(group.items) ? group.items.map(record) : [];
    const count = typeof group.activeCount === "number" ? group.activeCount : items.length;
    for (let index = 0; index < Math.max(count, items.length); index++) {
      const item = items[index] ?? {};
      const description = string(item.label) ?? label;
      rows.push({
        taskId: `${source}:${string(item.id) ?? index}`,
        kind,
        description,
        ...(kind === "command" ? { command: description } : {}),
        awaited: true,
      });
    }
  }
  const children = typeof waiting.children === "number" ? waiting.children : 0;
  if (children > 0)
    rows.push({
      taskId: "children",
      kind: "background_task",
      description: children === 1 ? "1 sub-agent" : `${children} sub-agents`,
      awaited: true,
    });
  return rows;
}

export const samePendingWork = (
  a: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
  b: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
) =>
  a.length === b.length &&
  a.every((row, i) => row.taskId === b[i]?.taskId && row.description === b[i]?.description);
