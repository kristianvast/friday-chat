import {
  MessageId,
  NodeId,
  TurnItemId,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import type * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import { toolOutputImages } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { OMO_PROVIDER as driver } from "./capabilities.ts";
import { record, string } from "./rpc.ts";

export const now = () => Effect.runSync(DateTime.now);
export const ref = (nativeId: string) => ({ driver, nativeId, strength: "strong" as const });

export interface OmoTaskSnapshot {
  readonly kind: "task" | "dag";
  readonly key: string;
  readonly title: string;
  readonly status: "completed" | "failed" | "cancelled" | "running";
  readonly entry: Record<string, unknown>;
}

/** OmO's task and DAG snapshots, one row per child; undefined for any other event. */
export function omoTasks(e: Record<string, unknown>): OmoTaskSnapshot[] | undefined {
  const channel = e.type === "extension_event" ? e.name : e.type;
  if (channel !== "omo.task.updated" && channel !== "omo.dag.updated") return undefined;
  const kind = channel === "omo.task.updated" ? ("task" as const) : ("dag" as const);
  const data = record(e.data);
  const tasks = kind === "task" ? data.tasks : data.runs;
  if (!Array.isArray(tasks)) return undefined;
  return tasks.map(record).flatMap((entry) => {
    const key = string(entry.task_id) ?? string(entry.run_id);
    if (!key) return [];
    const raw = entry.status;
    const status: "completed" | "failed" | "cancelled" | "running" =
      raw === "completed" || raw === "failed" || raw === "cancelled" ? raw : "running";
    const title =
      string(entry.task_summary) ?? string(entry.description) ?? string(entry.name) ?? key;
    return [{ kind, key, title, status, entry }];
  });
}
export const contentText = (v: unknown, kind = "text") =>
  typeof v === "string"
    ? v
    : Array.isArray(v)
      ? v
          .map(record)
          .filter((p) => p.type === kind)
          .map((p) => string(p[kind]) ?? "")
          .join("")
      : "";

export type Publish = (e: Adapter.ProviderAdapterV2Event) => void;

/** Each OmO task's row from the turn that first reported it; every snapshot repeats the whole list. */
export type TaskRows = Map<string, Extract<OrchestrationV2TurnItem, { type: "subagent" }>>;

// Calls that only record progress; text the agent writes around them still belongs to its answer.
const BOOKKEEPING_TOOLS = new Set(["todo", "create_goal", "update_goal", "memory"]);

export function turnContext(
  input: Adapter.ProviderAdapterV2TurnInput,
  turn: OrchestrationV2ProviderTurn,
  publish: Publish,
  taskRows: TaskRows,
) {
  const items = new Map<string, { ordinal: number; startedAt: DateTime.Utc }>();
  const base = (id: string) => {
    const stamp = now();
    const saved = items.get(id) ?? { ordinal: items.size + 1, startedAt: stamp };
    items.set(id, saved);
    return {
      ...saved,
      id: TurnItemId.make(`${turn.id}:${id}`),
      threadId: input.threadId,
      runId: input.runId,
      nodeId: input.rootNodeId,
      providerThreadId: input.providerThread.id,
      providerTurnId: turn.id,
      nativeItemRef: ref(id),
      parentItemId: null,
      updatedAt: stamp,
      completedAt: null,
    };
  };
  const item = (turnItem: OrchestrationV2TurnItem) =>
    publish({ type: "turn_item.updated", driver, turnItem });
  // Everything written after the last real tool call is the turn's answer.
  const answer = new Map<string, Extract<OrchestrationV2TurnItem, { type: "assistant_message" }>>();
  const markAnswer = () => {
    for (const message of answer.values())
      item({ ...message, phase: "final_answer", updatedAt: now() });
  };
  return { input, turn, publish, base, item, answer, markAnswer, taskRows };
}

export type TurnContext = ReturnType<typeof turnContext>;

export function turnStream(ctx: TurnContext) {
  const { input, base, item, publish } = ctx;
  let sequence = 0;
  let text = "";
  let thought = "";
  let ended = false;
  function flush(kind: "text" | "thinking", streaming: boolean) {
    const body = kind === "text" ? text : thought;
    if (!body) return;
    const row = base(`${kind}:${sequence}`);
    const fields = {
      ...row,
      streaming,
      title: null,
      status: streaming ? ("running" as const) : ("completed" as const),
      text: body,
      completedAt: streaming ? null : row.updatedAt,
    };
    if (kind === "thinking") {
      item({ ...fields, type: "reasoning" });
    } else {
      const id = MessageId.make(row.id);
      const message = { ...fields, type: "assistant_message" as const, messageId: id };
      item(message);
      if (!streaming) ctx.answer.set(row.id, message);
      publish({
        type: "message.updated",
        driver,
        message: {
          id,
          threadId: input.threadId,
          runId: input.runId,
          nodeId: input.rootNodeId,
          role: "assistant",
          createdBy: "agent",
          creationSource: "provider",
          text: body,
          attachments: [],
          streaming,
          createdAt: row.startedAt,
          updatedAt: row.updatedAt,
        },
      });
    }
  }
  function end(msg: Record<string, unknown>) {
    if (ended) return;
    text = contentText(msg.content) || text;
    thought = contentText(msg.content, "thinking") || thought;
    flush("text", false);
    flush("thinking", false);
    ended = true;
  }
  return {
    end,
    handle(e: Record<string, unknown>) {
      const msg = record(e.message);
      const delta = record(e.assistantMessageEvent);
      if (e.type === "message_start" && msg.role === "assistant") {
        sequence++;
        text = "";
        thought = "";
        ended = false;
      }
      if (e.type === "message_update" && typeof delta.delta === "string") {
        if (delta.type === "text_delta") {
          text += delta.delta;
          flush("text", true);
        }
        if (delta.type === "thinking_delta") {
          thought += delta.delta;
          flush("thinking", true);
        }
      }
      if (e.type === "message_end" && msg.role === "assistant") end(msg);
    },
  };
}

const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : undefined);

export function nativeActivity(ctx: TurnContext) {
  const args = new Map<string, Record<string, unknown>>();
  const outputs = new Map<string, string>();
  return (e: Record<string, unknown>) => {
    const id = string(e.toolCallId);
    const name = string(e.toolName);
    if (
      id &&
      name &&
      ["tool_execution_start", "tool_execution_update", "tool_execution_end"].includes(
        String(e.type),
      )
    ) {
      if (e.type === "tool_execution_start" && !BOOKKEEPING_TOOLS.has(name)) ctx.answer.clear();
      const input = e.args ? record(e.args) : (args.get(id) ?? {});
      args.set(id, input);
      const completed = e.type === "tool_execution_end";
      const result = record(completed ? e.result : e.partialResult);
      const details = record(result.details);
      const output = contentText(result.content);
      const b = ctx.base(id);
      const fileName =
        name === "edit" || name === "write" || name === "apply_patch"
          ? (string(input.path) ?? string(input.file_path) ?? string(details.path))
          : undefined;
      const fields = {
        ...b,
        title: string(input.summary) ?? string(input.description) ?? name,
        status: completed
          ? e.isError
            ? ("failed" as const)
            : ("completed" as const)
          : ("running" as const),
        completedAt: completed ? b.updatedAt : null,
      };
      if (name === "bash" || name === "powershell") {
        const previous = outputs.get(id) ?? "";
        if (output.startsWith(previous) && output.length > previous.length) {
          ctx.publish({
            type: "command_output.delta",
            driver,
            threadId: b.threadId,
            itemId: b.id,
            chunk: output.slice(previous.length),
          });
        }
        const exitCode = num(record(result.structuredContent).exit_code) ?? num(details.exitCode);
        ctx.item({
          ...fields,
          type: "command_execution",
          input: string(input.command) ?? "",
          ...(output || previous ? { output: output || previous } : {}),
          ...(exitCode === undefined ? {} : { exitCode }),
        });
        if (output) outputs.set(id, output);
      } else if (fileName) {
        const diffStr =
          string(details.patch) ?? (name === "apply_patch" ? string(input.patch) : undefined);
        const newStr = name === "write" ? string(input.content) : undefined;
        ctx.item({
          ...fields,
          type: "file_change",
          fileName,
          ...(diffStr ? { diffStr } : {}),
          ...(newStr ? { newStr } : {}),
        });
      } else {
        ctx.item({
          ...fields,
          type: "dynamic_tool",
          toolName: name,
          input,
          ...(result.content
            ? {
                output:
                  output && toolOutputImages(result.content).length === 0 ? output : result.content,
              }
            : {}),
        });
      }
      if (completed) {
        args.delete(id);
        outputs.delete(id);
      }
      return;
    }
    for (const { key, title, status, entry } of omoTasks(e) ?? []) {
      const first = ctx.taskRows.get(key);
      const row = first ? { ...first, updatedAt: now() } : ctx.base(key);
      const subagentId = NodeId.make(row.id);
      const agent = string(entry.category) ?? string(entry.agent_type);
      const chosen = record(entry.effective_model ?? entry.resolved_model);
      const provider = string(chosen.provider);
      const modelId = string(chosen.model_id);
      const prompt = string(entry.prompt) ?? "";
      const result = string(entry.result) ?? null;
      const progress =
        string(entry.progress) ??
        (entry.counts ? JSON.stringify(entry.counts) : String(entry.status ?? "running"));
      const toolCalls = num(record(entry.run_stats).tool_calls);
      const completedAt = status === "running" ? null : row.updatedAt;
      ctx.publish({
        type: "subagent.updated",
        driver,
        subagent: {
          id: subagentId,
          threadId: row.threadId,
          runId: row.runId,
          parentNodeId: ctx.input.rootNodeId,
          origin: "provider_native",
          createdBy: "agent",
          driver,
          providerInstanceId: ctx.input.providerThread.providerInstanceId,
          providerThreadId: ctx.input.providerThread.id,
          childThreadId: null,
          nativeTaskRef: ref(key),
          prompt,
          title,
          ...(agent ? { agent } : {}),
          // The catalog's slug, so the card names the model as the picker does.
          model: provider && modelId ? `${provider}/${modelId}` : (string(entry.model) ?? null),
          status,
          progress,
          ...(toolCalls === undefined ? {} : { toolCalls }),
          result,
          startedAt: row.startedAt,
          completedAt,
          updatedAt: row.updatedAt,
        },
      });
      const turnItem = {
        ...row,
        type: "subagent" as const,
        status,
        title,
        completedAt,
        subagentId,
        origin: "provider_native" as const,
        driver,
        providerInstanceId: ctx.input.providerThread.providerInstanceId,
        childThreadId: null,
        prompt,
        result,
        progress,
      };
      ctx.taskRows.set(key, turnItem);
      ctx.item(turnItem);
    }
  };
}
