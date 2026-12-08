import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";
import type * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import { subProviderDisplayName } from "@t3tools/shared/fridayModelLanes";
import * as DateTime from "effect/DateTime";
import { OMO_PROVIDER as driver } from "./capabilities.ts";
import { wakeNotification } from "./background.ts";
import { turnCompaction } from "./compaction.ts";
import type { DialogRouter } from "./dialogs.ts";
import { record, string } from "./rpc.ts";
import {
  nativeActivity,
  now,
  ref,
  turnContext,
  turnStream,
  type Publish,
  type TaskRows,
} from "./turn.ts";
const tokens = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;

const KNOWN_MODEL_LABELS: Readonly<Record<string, string>> = {
  "gemini-4-neon": "Gemini 4 Neon",
  "gemini-4-hydrogen": "Gemini 4 Hydrogen",
};

function formatModelSelector(selector: string): string {
  const slash = selector.indexOf("/");
  if (slash <= 0) return KNOWN_MODEL_LABELS[selector] ?? selector;
  const provider = selector.slice(0, slash);
  const rest = selector.slice(slash + 1);
  if (!rest) return selector;
  const colon = rest.indexOf(":");
  const modelId = colon > 0 ? rest.slice(0, colon) : rest;
  const suffix = colon > 0 ? rest.slice(colon) : "";
  const modelLabel = KNOWN_MODEL_LABELS[modelId] ?? modelId;
  return `${modelLabel}${suffix} (${subProviderDisplayName(provider)})`;
}

function fallbackReasonText(reason: string | undefined): string | undefined {
  switch (reason) {
    case "billing":
      return "the model's budget or usage limit is used up";
    case "transient":
      return "temporary provider error";
    case "hard-error":
      return "provider error";
    default:
      return undefined;
  }
}

function fallbackNoticeMessage(e: Record<string, unknown>): string | undefined {
  if (e.type !== "retry_fallback_applied") return undefined;
  const to = string(e.to);
  if (!to) return undefined;
  const from = string(e.from);
  const reason = fallbackReasonText(string(e.reason));
  const head = from
    ? `Switched from ${formatModelSelector(from)} to ${formatModelSelector(to)}`
    : `Switched to ${formatModelSelector(to)}`;
  return reason ? `${head} - ${reason}` : head;
}
export function activeTurn(
  input: Adapter.ProviderAdapterV2TurnInput,
  initial: OrchestrationV2ProviderTurn,
  publish: Publish,
  dialogs: DialogRouter,
  taskRows: TaskRows,
) {
  const ctx = turnContext(input, initial, publish, taskRows),
    stream = turnStream(ctx),
    activity = nativeActivity(ctx),
    compaction = turnCompaction(ctx);
  let turn = initial,
    stop: unknown,
    interrupted = false,
    wakes = 0,
    fallbacks = 0,
    max: number | undefined;
  const report = () =>
    publish({
      type: "provider_turn.updated",
      driver,
      threadId: input.threadId,
      providerTurn: turn,
    });
  const checkpoint = (id: string) => {
    turn = { ...turn, nativeTurnRef: ref(id) };
    report();
  };
  const usage = (u: Record<string, unknown>, total: unknown) => {
    const used = tokens(total);
    if (used === undefined) return;
    const inputTokens = tokens(u.input),
      outputTokens = tokens(u.output),
      cachedInputTokens = tokens(u.cacheRead);
    turn = {
      ...turn,
      tokenUsage: {
        ...turn.tokenUsage,
        usedTokens: used,
        ...(max ? { maxTokens: max } : {}),
        ...(inputTokens !== undefined ? { inputTokens } : {}),
        ...(outputTokens !== undefined ? { outputTokens } : {}),
        ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
        updatedAt: DateTime.formatIso(now()),
      },
    };
    report();
  };
  return {
    input,
    turn: initial,
    activity,
    report,
    interrupt() {
      interrupted = true;
    },
    wasAborted() {
      return interrupted || compaction.wasAborted();
    },
    completeCompaction(data: unknown) {
      compaction.complete(data);
    },
    failCompaction(message: string, aborted = false) {
      compaction.fail(message, aborted);
    },
    state(data: unknown, publishUsage = true) {
      const s = record(data),
        u = record(s.contextUsage);
      max = tokens(u.contextWindow) ?? tokens(record(s.model).contextWindow);
      if (publishUsage) usage({}, u.tokens);
    },
    handle(e: Record<string, unknown>) {
      stream.handle(e);
      activity(e);
      dialogs.handle(e, ctx);
      const msg = record(e.message),
        u = record(msg.usage ?? record(record(e.assistantMessageEvent).partial).usage);
      if (msg.role === "assistant" || e.type === "message_update") usage(u, u.totalTokens);
      const notification = e.type === "message_start" ? wakeNotification(msg) : undefined;
      if (notification) {
        const row = ctx.base(`wake:${++wakes}`);
        ctx.item({
          ...row,
          type: "notification",
          status: "completed",
          title: null,
          completedAt: row.updatedAt,
          ...notification,
        });
      }
      const fallback = fallbackNoticeMessage(e);
      if (fallback) {
        const row = ctx.base(`fallback:${++fallbacks}`);
        ctx.item({
          ...row,
          type: "system_notice",
          status: "completed",
          title: null,
          completedAt: row.updatedAt,
          level: "warning",
          message: fallback,
        });
      }
      compaction.handle(e);
      if (e.type === "entry_appended") {
        const id = string(record(e.entry).id);
        if (id) checkpoint(id);
      }
      if (e.type === "agent_end") {
        const last = Array.isArray(e.messages)
          ? e.messages.map(record).findLast((m) => m.role === "assistant")
          : undefined;
        stop = last?.stopReason;
        stream.end(last ?? {});
      }
    },
    checkpoint,
    finish(broken = false, failed = false, failureMessage?: string) {
      stream.end({});
      dialogs.closeTurn();
      const base = {
        type: "turn.terminal" as const,
        driver,
        providerThreadId: turn.providerThreadId,
        providerTurnId: turn.id,
        runOrdinal: input.runOrdinal,
        threadDisposition: broken ? ("broken" as const) : ("reusable" as const),
      };
      if (broken || failed || stop === "error")
        publish({
          ...base,
          status: "failed",
          failureItemOrdinal: ctx.base("failure").ordinal,
          failure: {
            class: broken ? "transport_error" : "provider_error",
            message: broken
              ? (failureMessage ?? "OmO RPC process exited.")
              : (failureMessage ?? "OmO could not complete the response."),
            code: null,
            retryable: null,
          },
        });
      else {
        const completed = !interrupted && !compaction.wasAborted() && stop !== "aborted";
        if (completed) ctx.markAnswer();
        publish({ ...base, status: completed ? "completed" : "interrupted", failure: null });
      }
    },
  };
}
