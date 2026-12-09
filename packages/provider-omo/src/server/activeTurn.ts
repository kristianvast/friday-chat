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
  // Friday Cloud stays out of chat; the picker and settings name it.
  if (provider === "friday-cloud") return `${modelLabel}${suffix}`;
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
function formatExhaustedFallback(e: Record<string, unknown>): string | undefined {
  const chainKey = string(e.chainKey);
  const lastError = string(e.lastError);
  const failures = Array.isArray(e.failures)
    ? e.failures
        .map(record)
        .map((entry) => {
          const model = string(entry.model);
          const error = string(entry.error);
          if (!model && !error) return undefined;
          if (model && error) return `${formatModelSelector(model)}: ${error}`;
          return error ?? (model ? formatModelSelector(model) : undefined);
        })
        .filter((line): line is string => line !== undefined)
    : [];
  if (failures.length > 0) {
    const head = chainKey
      ? `All fallback models failed for ${formatModelSelector(chainKey)}:`
      : "All fallback models failed:";
    return `${head}\n${failures.map((line) => `- ${line}`).join("\n")}`;
  }
  if (chainKey && lastError) {
    return `All fallback models failed for ${formatModelSelector(chainKey)}: ${lastError}`;
  }
  return lastError;
}

function sentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const capped = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
}

function formatStructuredFailureHint(
  failure: Record<string, unknown> | undefined,
  hasRawError: boolean,
): string | undefined {
  if (!failure) return undefined;
  const category = string(failure.category);
  const reason = string(failure.reason);
  const action = string(failure.action);
  const parts: string[] = [];
  // For "unknown", OmO's reason is generic ("the provider returned an unexpected error");
  // keep it only when we have no raw errorMessage from the provider.
  if (reason && (!hasRawError || category !== "unknown")) {
    parts.push(sentence(reason));
  }
  if (action) {
    parts.push(sentence(action));
  }
  if (parts.length === 0) {
    const status =
      typeof failure.httpStatus === "number" ? `HTTP ${failure.httpStatus}` : undefined;
    const code = string(failure.code);
    const meta = [status, code].filter(Boolean).join(" ");
    if (meta) parts.push(`Provider error (${meta}).`);
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

function clampFailureMessage(message: string, fallback: string, maxLength = 4_096): string {
  const trimmed = message.trim();
  if (!trimmed) return fallback;
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 3).trimEnd()}...`;
}

function failureClassFromOmo(
  failure: Record<string, unknown> | undefined,
  errorCause: Record<string, unknown> | undefined,
): "usage_limit" | "provider_error" | "transport_error" | "permission_error" | "validation_error" {
  switch (string(failure?.category)) {
    case "quota":
    case "rate_limit":
      return "usage_limit";
    case "auth":
    case "sign_in_required":
      return "permission_error";
    case "invalid_request":
    case "context_limit":
      return "validation_error";
    case "network":
      return "transport_error";
  }
  const causeType = string(errorCause?.type);
  if (causeType === "usage_limit") return "usage_limit";
  if (causeType === "sign_in_required") return "permission_error";
  return "provider_error";
}

function failureRetryableFromOmo(failure: Record<string, unknown> | undefined): boolean | null {
  switch (string(failure?.category)) {
    case "rate_limit":
    case "provider_unavailable":
    case "network":
    case "request_refused":
      return true;
    case "auth":
    case "sign_in_required":
    case "policy_refusal":
    case "model_unavailable":
    case "quota":
    case "context_limit":
    case "invalid_request":
      return false;
    default:
      return null;
  }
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
    omoErrorMessage: string | undefined,
    messageErrorMessage: string | undefined,
    omoFailure: Record<string, unknown> | undefined,
    omoErrorCause: Record<string, unknown> | undefined,
    messageErrorCause: Record<string, unknown> | undefined,
    exhaustedFallback: string | undefined,
    retryFinalError: string | undefined,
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
      if (e.type === "message_start" && msg.role === "assistant") {
        messageErrorMessage = undefined;
        messageErrorCause = undefined;
      }
      if (e.type === "message_end" && msg.role === "assistant" && msg.stopReason === "error") {
        const nextMessage = string(msg.errorMessage);
        if (nextMessage) messageErrorMessage = nextMessage;
        const causeRecord = record(msg.errorCause);
        if (Object.keys(causeRecord).length > 0) messageErrorCause = causeRecord;
      }
      if (e.type === "auto_retry_end") {
        if (e.success === true) {
          retryFinalError = undefined;
        } else if (e.success === false) {
          const finalError = string(e.finalError);
          if (finalError) retryFinalError = finalError;
        }
      }
      if (e.type === "retry_fallback_exhausted") {
        const formatted = formatExhaustedFallback(e);
        if (formatted) exhaustedFallback = formatted;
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
        const failureRecord = record(e.failure);
        const hasStructuredFailure = Object.keys(failureRecord).length > 0;
        if (stop === "error" || hasStructuredFailure) {
          const nextMessage = string(last?.errorMessage) ?? messageErrorMessage;
          if (nextMessage) omoErrorMessage = nextMessage;
          omoFailure = hasStructuredFailure ? failureRecord : undefined;
          const causeRecord = record(last?.errorCause);
          omoErrorCause = Object.keys(causeRecord).length > 0 ? causeRecord : messageErrorCause;
        } else {
          omoErrorMessage = undefined;
          messageErrorMessage = undefined;
          omoFailure = undefined;
          omoErrorCause = undefined;
          messageErrorCause = undefined;
          exhaustedFallback = undefined;
          retryFinalError = undefined;
        }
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
      if (broken || failed || stop === "error") {
        const defaultMessage = broken
          ? "OmO RPC process exited."
          : "OmO could not complete the response.";
        let composedMessage: string;
        if (broken || failureMessage) {
          composedMessage = failureMessage ?? defaultMessage;
        } else {
          const rawError =
            exhaustedFallback ?? omoErrorMessage ?? messageErrorMessage ?? retryFinalError;
          const hint = formatStructuredFailureHint(omoFailure, Boolean(rawError));
          if (rawError && hint) {
            composedMessage = rawError.toLowerCase().includes(hint.toLowerCase())
              ? rawError
              : `${rawError}\n${hint}`;
          } else {
            composedMessage = rawError ?? hint ?? defaultMessage;
          }
        }
        const rawCode = broken
          ? undefined
          : (string(omoFailure?.code) ?? string(omoFailure?.category));
        publish({
          ...base,
          status: "failed",
          failureItemOrdinal: ctx.base("failure").ordinal,
          failure: {
            class: broken
              ? "transport_error"
              : failureClassFromOmo(omoFailure, omoErrorCause ?? messageErrorCause),
            message: clampFailureMessage(composedMessage, defaultMessage),
            code: rawCode ? rawCode.slice(0, 128) : null,
            retryable: broken ? null : failureRetryableFromOmo(omoFailure),
          },
        });
      } else {
        const completed = !interrupted && !compaction.wasAborted() && stop !== "aborted";
        if (completed) ctx.markAnswer();
        publish({ ...base, status: completed ? "completed" : "interrupted", failure: null });
      }
    },
  };
}
