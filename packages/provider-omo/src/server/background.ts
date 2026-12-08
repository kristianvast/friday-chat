import type {
  OrchestrationV2Notification,
  OrchestrationV2PendingBackgroundTask,
  ThreadId,
} from "@t3tools/contracts";
import {
  backgroundWorkNotification,
  type BackgroundWorkReport,
} from "@t3tools/provider-core/server/notification";
import { record, string } from "./rpc.ts";
import { contentText } from "./turn.ts";

const SOURCES: Record<string, { kind: "monitor" | "command" | "background_task"; label: string }> =
  {
    "terminal-monitors": { kind: "monitor", label: "Monitor" },
    "terminal-background-sessions": { kind: "command", label: "Background shell" },
    "senpi-codemode": { kind: "background_task", label: "Background code cell" },
  };

// OmO resumes by itself when any of this ends, so each row is awaited.
export function pendingWork(
  lifecycle: unknown,
  tasks: ReadonlyMap<
    string,
    { title: string; running: boolean; childThreadId?: ThreadId }
  > = new Map(),
): OrchestrationV2PendingBackgroundTask[] {
  const waiting = record(record(lifecycle).waitingOn);
  const rows: OrchestrationV2PendingBackgroundTask[] = [];
  for (const group of Array.isArray(waiting.background) ? waiting.background.map(record) : []) {
    const source = string(group.source);
    if (!source || source.startsWith("delivery:")) continue;
    const { kind, label } = SOURCES[source] ?? { kind: "background_task", label: source };
    const items = Array.isArray(group.items) ? group.items.map(record) : [];
    const total =
      typeof group.activeCount === "number"
        ? Math.max(group.activeCount, items.length)
        : items.length;
    for (let index = 0; index < total; index++) {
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
  // A child's row takes its task card's id, so the pending list counts the two once. A task
  // that just finished keeps its slot until OmO stops counting it.
  const named = [...tasks]
    .sort(([, a], [, b]) => Number(b.running) - Number(a.running))
    .slice(0, children);
  for (const [taskId, task] of named)
    rows.push({
      taskId,
      kind: "subagent",
      description: task.title,
      ...(task.childThreadId ? { childThreadId: task.childThreadId } : {}),
      awaited: true,
    });
  const unnamed = children - named.length;
  if (unnamed > 0)
    rows.push({
      taskId: "children",
      kind: "background_task",
      description: unnamed === 1 ? "1 sub-agent" : `${unnamed} sub-agents`,
      awaited: true,
    });
  return rows;
}

type Outcome = OrchestrationV2Notification["outcome"];

const exitCode = (text: string): number | undefined => {
  const code = /exit code (-?\d+)/.exec(text)?.[1];
  return code === undefined ? undefined : Number(code);
};

const exitOutcome = (code: number | undefined): Outcome | undefined => {
  if (code === undefined) return undefined;
  return code === 0 ? "completed" : "failed";
};

const statusOutcome = (status: unknown): Outcome => {
  switch (status) {
    case "completed":
      return "completed";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
      return "cancelled";
    default:
      return "unknown";
  }
};

// The message OmO adds when something it waited on wakes it; the omo CLI shows these as they arrive.
export function wakeNotification(
  message: Record<string, unknown>,
): OrchestrationV2Notification | undefined {
  if (message.role !== "custom") return undefined;
  const text = contentText(message.content)
    .replace(/<\/?system-reminder>/g, "")
    .trim();
  const details = record(message.details);
  const withText = (notification: OrchestrationV2Notification) =>
    text ? { ...notification, detail: text } : notification;
  switch (message.customType) {
    case "senpi-monitor:notification": {
      const outcome = exitOutcome(exitCode(text)) ?? "updated";
      const monitors = Array.isArray(details.monitors) ? details.monitors.map(record) : [];
      const reports: BackgroundWorkReport[] = monitors.map((monitor) => ({
        kind: "monitor",
        label: string(monitor.description),
        outcome,
      }));
      return withText(
        backgroundWorkNotification(reports) ??
          backgroundWorkNotification([{ kind: "monitor", outcome }]),
      );
    }
    case "senpi-terminal:notification": {
      const code = exitCode(text);
      return withText(
        backgroundWorkNotification([
          {
            kind: "command",
            label:
              string(record(details.backgroundAge).description) ??
              /terminal session (\S+)/.exec(text)?.[1],
            outcome:
              exitOutcome(code) ?? (/\b(killed|failed)\b/.test(text) ? "failed" : "completed"),
            ...(code === undefined ? {} : { exitCode: code }),
          },
        ]),
      );
    }
    case "senpi-codemode:notification": {
      const head = text.split("\n")[0] ?? "";
      let outcome: Outcome = "completed";
      let verb = "finished";
      if (/\bfailed\b/.test(head)) {
        outcome = "failed";
        verb = "failed";
      } else if (/\b(cancelled|stopped)\b/.test(head)) {
        outcome = "cancelled";
        verb = "was stopped";
      }
      return withText({
        source: { kind: "background_task" },
        outcome,
        summary: `Background code cell ${verb}`,
      });
    }
    case "omo-senpi:wake": {
      const producers = Array.isArray(details.producerDetails)
        ? details.producerDetails.map(record)
        : [];
      const reports: BackgroundWorkReport[] = producers.flatMap((producer) =>
        producer.customType === "senpi-task.completion" && Array.isArray(producer.details)
          ? producer.details.map(record).map((task) => ({
              kind: "subagent" as const,
              label: string(task.description) ?? string(task.name) ?? string(task.task_id),
              outcome: statusOutcome(task.status),
            }))
          : [],
      );
      return withText(
        backgroundWorkNotification(reports) ??
          backgroundWorkNotification([{ kind: "background_task", outcome: "updated" }]),
      );
    }
    case "goal-continuation":
      return {
        source: { kind: "background_task" },
        outcome: "updated",
        summary: "Continuing toward the goal",
      };
    case "senpi.todo-owed":
      return withText({
        source: { kind: "background_task" },
        outcome: "updated",
        summary: "Continuing open todo work",
      });
  }
  return undefined;
}

export const samePendingWork = (
  a: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
  b: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
) =>
  a.length === b.length &&
  a.every((row, i) => row.taskId === b[i]?.taskId && row.description === b[i]?.description);
