import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";
import type * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import { OMO_PROVIDER as driver } from "./capabilities.ts";
import { wakeNotification } from "./background.ts";
import { dialogRouter } from "./dialogs.ts";
import { record, string } from "./rpc.ts";
import { nativeActivity, now, ref, turnContext, turnStream, type Publish } from "./turn.ts";
const tokens = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;
export function activeTurn(
  input: Adapter.ProviderAdapterV2TurnInput,
  initial: OrchestrationV2ProviderTurn,
  publish: Publish,
  send: (id: string, r: Record<string, unknown>) => void,
) {
  const ctx = turnContext(input, initial, publish),
    stream = turnStream(ctx),
    activity = nativeActivity(ctx),
    dialogs = dialogRouter(ctx, send);
  let turn = initial,
    stop: unknown,
    interrupted = false,
    wakes = 0,
    max: number | undefined;
  const report = () =>
    publish({
      type: "provider_turn.updated",
      driver,
      threadId: input.threadId,
      providerTurn: turn,
    });
  const usage = (u: Record<string, unknown>, total: unknown) => {
    const used = tokens(total);
    if (used === undefined) return;
    turn = {
      ...turn,
      tokenUsage: {
        ...turn.tokenUsage,
        usedTokens: used,
        ...(max ? { maxTokens: max } : {}),
        ...(tokens(u.input) !== undefined ? { inputTokens: tokens(u.input) } : {}),
        ...(tokens(u.output) !== undefined ? { outputTokens: tokens(u.output) } : {}),
        ...(tokens(u.cacheRead) !== undefined ? { cachedInputTokens: tokens(u.cacheRead) } : {}),
        updatedAt: DateTime.formatIso(now()),
      },
    };
    report();
  };
  return {
    input,
    turn: initial,
    dialogs,
    activity,
    report,
    interrupt() {
      interrupted = true;
    },
    state(data: unknown) {
      const s = record(data),
        u = record(s.contextUsage);
      max = tokens(u.contextWindow) ?? tokens(record(s.model).contextWindow);
      usage({}, u.tokens);
    },
    handle(e: Record<string, unknown>) {
      stream.handle(e);
      activity(e);
      dialogs.handle(e);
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
      if (e.type === "entry_appended") {
        const entry = record(e.entry),
          id = string(entry.id);
        if (id) {
          turn = { ...turn, nativeTurnRef: ref(id) };
          report();
        }
      }
      if (e.type === "agent_end") {
        const last = Array.isArray(e.messages)
          ? e.messages.map(record).findLast((m) => m.role === "assistant")
          : undefined;
        stop = last?.stopReason;
        stream.end(last ?? {});
      }
    },
    checkpoint(id: string) {
      turn = { ...turn, nativeTurnRef: ref(id) };
      report();
    },
    finish(broken = false, failed = false) {
      stream.end({});
      dialogs.close();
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
            message: broken ? "OmO RPC process exited." : "OmO could not complete the response.",
            code: null,
            retryable: null,
          },
        });
      else {
        const completed = !interrupted && stop !== "aborted";
        if (completed) ctx.markAnswer();
        publish({ ...base, status: completed ? "completed" : "interrupted", failure: null });
      }
    },
  };
}
