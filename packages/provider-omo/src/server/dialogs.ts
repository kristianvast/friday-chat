import {
  NodeId,
  RuntimeRequestId,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type ProviderApprovalOption,
} from "@t3tools/contracts";
import type { ProviderAdapterV2RuntimeRequestResponseInput as Response } from "@t3tools/provider-core/server/ProviderAdapter";
import { OMO_PROVIDER as driver } from "./capabilities.ts";
import { record, string } from "./rpc.ts";
import { now, ref, type TurnContext } from "./turn.ts";

type Frame = Record<string, unknown>;
const DIALOG_METHODS = new Set(["select", "confirm", "input", "editor", "question"]);
const ALLOW_ONCE_RE = /^allow(?: once| this change)?$/i;
const ALLOW_ALWAYS_RE = /^allow always$/i;
const DENY_RE = /^(deny|block)$/i;
const DENY_WITH_FEEDBACK_RE = /^deny with feedback$/i;

const strings = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

function questions(e: Frame, id: string): OrchestrationV2UserInputQuestion[] {
  const title = string(e.title) ?? "Question";
  if (e.method !== "question") {
    return [
      {
        id,
        header: title,
        question: string(e.message) ?? string(e.placeholder) ?? title,
        options: strings(e.options).map((label) => ({ label, description: label, value: label })),
        allowCustomAnswer: e.method !== "select",
        ...(e.method === "editor" ? { initialAnswer: string(e.prefill) ?? "" } : {}),
      },
    ];
  }
  if (!Array.isArray(e.questions)) return [];
  return e.questions.flatMap((raw) => {
    const q = record(raw);
    const qid = string(q.id);
    const question = string(q.question);
    if (!qid || !question) return [];
    const options = Array.isArray(q.options)
      ? q.options.flatMap((rawOpt) => {
          const o = record(rawOpt);
          const label = string(o.label);
          if (!label) return [];
          return [{ label, description: string(o.description) ?? label }];
        })
      : [];
    return [
      {
        id: qid,
        question,
        header: string(q.header) ?? "Question",
        multiSelect: q.multiSelect === true,
        allowCustomAnswer: true,
        options,
      },
    ];
  });
}

function approvalOptions(e: Frame): ProviderApprovalOption[] {
  const native = strings(e.options);
  const allow = native.find((o) => ALLOW_ONCE_RE.test(o)) ?? "Allow once";
  const always = native.find((o) => ALLOW_ALWAYS_RE.test(o));
  const deny = native.find((o) => DENY_RE.test(o)) ?? "Deny";
  return [
    { decision: "accept", label: allow },
    ...(always ? [{ decision: "acceptAlways" as const, label: always }] : []),
    { decision: "decline", label: deny },
  ];
}

function reply(
  e: Frame,
  qs: OrchestrationV2UserInputQuestion[],
  approval: boolean,
  r: Response,
  queueFeedback: (text: string) => void,
): Frame {
  const allow =
    r.decision === "accept" || r.decision === "acceptForSession" || r.decision === "acceptAlways";
  if (r.decision === "cancel") return { cancelled: true };
  if (e.method === "confirm") return { confirmed: allow };
  if (approval) {
    const options = strings(e.options);
    const feedback = r.feedback?.trim();
    if (r.decision === "decline" && feedback) {
      const withFeedback = options.find((o) => DENY_WITH_FEEDBACK_RE.test(o));
      if (withFeedback) {
        queueFeedback(feedback);
        return { value: withFeedback };
      }
    }
    // Never widen a session-scoped grant into OmO's persistent "Allow always".
    let match: RegExp;
    if (r.decision === "acceptAlways") match = ALLOW_ALWAYS_RE;
    else if (allow) match = ALLOW_ONCE_RE;
    else match = DENY_RE;
    const value = options.find((o) => match.test(o));
    return value ? { value } : { cancelled: true };
  }
  if (e.method === "question") {
    const answers: Record<string, { selected: string[]; text?: string }> = {};
    for (const q of qs) {
      const value = r.answers?.[q.id];
      if (value === undefined) continue;
      const obj = record(value);
      let vals: string[];
      if (typeof value === "string") vals = [value];
      else if (Array.isArray(value)) vals = strings(value);
      else vals = strings(obj.selected);
      const selected = vals.filter((v) => q.options.some((o) => o.label === v));
      const text = string(obj.text) ?? vals.filter((v) => !selected.includes(v)).join("\n");
      answers[q.id] = { selected, ...(text ? { text } : {}) };
    }
    return Object.keys(answers).length || r.feedback
      ? { answers, ...(r.feedback ? { comment: r.feedback } : {}) }
      : { cancelled: true };
  }
  const value = r.answers?.[String(e.id)];
  return typeof value === "string" && (e.method !== "select" || strings(e.options).includes(value))
    ? { value }
    : { cancelled: true };
}

export function dialogRouter(ctx: TurnContext, send: (id: string, response: Frame) => void) {
  const pending = new Map<
    string,
    { answer: (r: Response) => void; close: () => void; nativeId: string }
  >();
  const feedbackByToolCall = new Map<string, string>();
  return {
    handle(e: Frame) {
      if (e.type === "question_resolved" || e.type === "ui_request_resolved") {
        for (const p of pending.values()) if (p.nativeId === (e.id ?? e.uiRequestId)) p.close();
        return;
      }
      const id = string(e.id);
      if (e.type !== "extension_ui_request" || !id || !DIALOG_METHODS.has(String(e.method))) return;
      const toolCallId = string(e.toolCallId);
      if (e.method === "input" && toolCallId) {
        const text = feedbackByToolCall.get(toolCallId);
        if (text !== undefined) {
          feedbackByToolCall.delete(toolCallId);
          send(id, { value: text });
          return;
        }
      }
      const base = ctx.base(`dialog:${id}`);
      const requestId = RuntimeRequestId.make(base.id);
      if (pending.has(requestId)) return;
      const title = string(e.title) ?? "Question";
      const nodeId = NodeId.make(requestId);
      const approval =
        e.method === "confirm" || (e.method === "select" && /^Permission required:/i.test(title));
      const qs = approval ? [] : questions(e, id);
      let kind: "file-change" | "file-read" | "command" = "command";
      if (
        /^Permission required:\s*(edit|write|apply[._-]?patch)/i.test(title) ||
        (e.method === "confirm" && /(edit|write|patch)/i.test(title))
      ) {
        kind = "file-change";
      } else if (/^Permission required:\s*read/i.test(title)) {
        kind = "file-read";
      }
      const supportsFeedback =
        approval && strings(e.options).some((o) => DENY_WITH_FEEDBACK_RE.test(o));
      const request: OrchestrationV2RuntimeRequest = {
        id: requestId,
        nodeId,
        providerTurnId: ctx.turn.id,
        nativeRequestRef: ref(id),
        kind: approval ? kind : "user_input",
        status: "pending",
        responseCapability: {
          type: "live",
          providerSessionId: ctx.input.providerThread.providerSessionId!,
          ...(supportsFeedback ? { supportsFeedback: true } : {}),
        },
        createdAt: base.startedAt,
        resolvedAt: null,
      };
      const node: OrchestrationV2ExecutionNode = {
        id: nodeId,
        threadId: base.threadId,
        runId: base.runId,
        parentNodeId: ctx.input.rootNodeId,
        rootNodeId: ctx.input.rootNodeId,
        kind: approval ? "approval_request" : "user_input_request",
        status: "waiting",
        countsForRun: false,
        providerThreadId: base.providerThreadId,
        providerTurnId: base.providerTurnId,
        nativeItemRef: ref(id),
        runtimeRequestId: requestId,
        checkpointScopeId: null,
        startedAt: base.startedAt,
        completedAt: null,
      };
      const fields = { ...base, nodeId, title, status: "waiting" as const, requestId };
      const item: OrchestrationV2TurnItem = approval
        ? {
            ...fields,
            type: "approval_request",
            requestKind: kind,
            prompt: string(e.message) ?? title,
            options: approvalOptions(e),
          }
        : { ...fields, type: "user_input_request", questions: qs };
      const emit = (status: OrchestrationV2RuntimeRequest["status"]) => {
        const at = status === "pending" ? null : now();
        let phase: "waiting" | "completed" | "cancelled" = "cancelled";
        if (status === "pending") phase = "waiting";
        else if (status === "resolved") phase = "completed";
        ctx.publish({
          type: "runtime_request.updated",
          driver,
          threadId: base.threadId,
          runtimeRequest: { ...request, status, resolvedAt: at },
        });
        ctx.publish({
          type: "node.updated",
          driver,
          node: { ...node, status: phase, completedAt: at },
        });
        ctx.item({ ...item, status: phase, completedAt: at, updatedAt: at ?? base.updatedAt });
      };
      let timeout: AbortSignal | undefined;
      const expire = () => close("expired");
      const close = (status: OrchestrationV2RuntimeRequest["status"]) => {
        if (!pending.delete(requestId)) return;
        timeout?.removeEventListener("abort", expire);
        emit(status);
      };
      pending.set(requestId, {
        nativeId: id,
        answer(r) {
          send(
            id,
            reply(e, qs, approval, r, (text) => {
              if (toolCallId) feedbackByToolCall.set(toolCallId, text);
            }),
          );
          close("resolved");
        },
        close() {
          close("cancelled");
        },
      });
      const ms = e.remainingMs ?? e.timeout;
      if (typeof ms === "number" && ms >= 0) {
        timeout = AbortSignal.timeout(Math.floor(ms));
        timeout.addEventListener("abort", expire, { once: true });
      }
      emit("pending");
    },
    answer(r: Response) {
      const p = pending.get(r.requestId);
      if (!p) throw new Error("Unknown or expired OmO request");
      p.answer(r);
    },
    close() {
      feedbackByToolCall.clear();
      for (const p of pending.values()) p.close();
    },
  };
}
