import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";
import type * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import { describe, expect, it } from "vite-plus/test";
import { activeTurn } from "./activeTurn.ts";
import { dialogRouter, type DialogSession } from "./dialogs.ts";

const input = {
  threadId: "thread-1",
  runId: "run-1",
  rootNodeId: "node-1",
  runOrdinal: 1,
  providerThread: { id: "provider-thread-1", providerInstanceId: "omo" },
} as unknown as Adapter.ProviderAdapterV2TurnInput;
const turn = { id: "turn-1", providerThreadId: "provider-thread-1" } as OrchestrationV2ProviderTurn;
const noDialogs = dialogRouter(
  () => {},
  () => {},
  () => undefined,
);

const say = (text: string) => [
  { type: "message_start", message: { role: "assistant" } },
  { type: "message_end", message: { role: "assistant", content: [{ type: "text", text }] } },
];
const call = (toolCallId: string, toolName: string) => [
  { type: "tool_execution_start", toolCallId, toolName, args: {} },
  { type: "tool_execution_end", toolCallId, toolName, result: { content: [] } },
];

function finalAnswers(events: ReadonlyArray<Record<string, unknown>>, interrupted = false) {
  const published: Adapter.ProviderAdapterV2Event[] = [];
  const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
  for (const e of events) active.handle(e);
  if (interrupted) active.interrupt();
  active.finish();
  return published.flatMap((e) =>
    e.type === "turn_item.updated" &&
    e.turnItem.type === "assistant_message" &&
    e.turnItem.phase === "final_answer"
      ? [e.turnItem.text]
      : [],
  );
}

describe("omo turn answer", () => {
  it("keeps the wrap-up written before a closing bookkeeping call", () => {
    expect(
      finalAnswers([
        ...say("Fixed the scroll. Tests pass."),
        ...call("t1", "todo"),
        ...say("Done."),
      ]),
    ).toEqual(["Fixed the scroll. Tests pass.", "Done."]);
  });

  it("drops text written before real work", () => {
    expect(
      finalAnswers([...say("Let me check."), ...call("t1", "bash"), ...say("All green.")]),
    ).toEqual(["All green."]);
  });

  it("marks nothing when the turn is interrupted", () => {
    expect(finalAnswers(say("Half way."), true)).toEqual([]);
  });
});

describe("omo tool output", () => {
  const toolOutput = (content: ReadonlyArray<Record<string, unknown>>) => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({ type: "tool_execution_start", toolCallId: "t1", toolName: "read", args: {} });
    active.handle({
      type: "tool_execution_end",
      toolCallId: "t1",
      toolName: "read",
      result: { content },
    });
    return published.flatMap((e) =>
      e.type === "turn_item.updated" && e.turnItem.type === "dynamic_tool"
        ? [e.turnItem.output]
        : [],
    );
  };

  it("keeps the image blocks a tool returns beside its text", () => {
    const content = [
      { type: "text", text: "Read image file [image/png]" },
      { type: "image", data: "AAAA", mimeType: "image/png" },
    ];
    expect(toolOutput(content).at(-1)).toEqual(content);
  });

  it("stores text-only output as text", () => {
    expect(toolOutput([{ type: "text", text: "hello" }]).at(-1)).toBe("hello");
  });

  it("titles a tool row with the summary the agent wrote, else the tool name", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    const args = { code: "1", summary: "Reading the config" };
    active.handle({ type: "tool_execution_start", toolCallId: "t1", toolName: "eval", args });
    active.handle({ type: "tool_execution_start", toolCallId: "t2", toolName: "lsp", args: {} });
    expect(
      published.flatMap((e) =>
        e.type === "turn_item.updated" && e.turnItem.type === "dynamic_tool"
          ? [e.turnItem.title]
          : [],
      ),
    ).toEqual(["Reading the config", "lsp"]);
  });
});

describe("omo task snapshots", () => {
  it("keeps a task on the row of the turn that first reported it", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const taskRows = new Map();
    const snapshot = (tasks: ReadonlyArray<[string, string]>) => ({
      type: "extension_event",
      name: "omo.task.updated",
      data: { tasks: tasks.map(([task_id, status]) => ({ task_id, status })) },
    });
    const first = activeTurn(input, turn, (e) => published.push(e), noDialogs, taskRows);
    first.handle(snapshot([["st_a", "running"]]));
    first.finish();
    const next = activeTurn(
      { ...input, runId: "run-2" } as Adapter.ProviderAdapterV2TurnInput,
      { ...turn, id: "turn-2" } as OrchestrationV2ProviderTurn,
      (e) => published.push(e),
      noDialogs,
      taskRows,
    );
    next.handle(
      snapshot([
        ["st_a", "completed"],
        ["st_b", "running"],
      ]),
    );
    expect(
      published.flatMap((e) =>
        e.type === "turn_item.updated" && e.turnItem.type === "subagent"
          ? [[e.turnItem.subagentId, e.turnItem.runId, e.turnItem.status]]
          : [],
      ),
    ).toEqual([
      ["turn-1:st_a", "run-1", "running"],
      ["turn-1:st_a", "run-1", "completed"],
      ["turn-2:st_b", "run-2", "running"],
    ]);
  });

  it("reports the tool calls a task has made", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({
      type: "extension_event",
      name: "omo.task.updated",
      data: {
        tasks: [
          { task_id: "st_a", status: "running", run_stats: { tool_calls: 12 } },
          { task_id: "st_b", status: "running" },
        ],
      },
    });
    expect(
      published.flatMap((e) =>
        e.type === "subagent.updated" ? [[e.subagent.title, e.subagent.toolCalls]] : [],
      ),
    ).toEqual([
      ["st_a", 12],
      ["st_b", undefined],
    ]);
  });
});

describe("omo wakes during a turn", () => {
  it("shows each wake OmO receives as a notification, but not the context it adds", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    const custom = (customType: string, content: string) => ({
      type: "message_start",
      message: { role: "custom", customType, content, details: {} },
    });
    active.handle(custom("environment-context", "<environment_context/>"));
    active.handle(custom("senpi-codemode:notification", "Detached eval cell t1 (js) completed."));
    active.handle(custom("senpi.todo-owed", "The turn ended with open todo work."));
    expect(
      published.flatMap((e) =>
        e.type === "turn_item.updated" && e.turnItem.type === "notification"
          ? [e.turnItem.summary]
          : [],
      ),
    ).toEqual(["Background code cell finished", "Continuing open todo work"]);
  });
});

describe("omo model fallback notices", () => {
  it("emits a warning system_notice for each retry_fallback_applied event", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({
      type: "retry_fallback_applied",
      from: "friday-cloud/gemini-4-neon",
      to: "anthropic-subscription/claude-sonnet-4-6",
      chainKey: "friday-cloud/gemini-4-neon",
      reason: "billing",
      scope: "turn",
    });
    active.handle({
      type: "retry_fallback_applied",
      from: "anthropic-subscription/claude-sonnet-4-6",
      to: "openai/gpt-5.4",
      chainKey: "friday-cloud/gemini-4-neon",
      reason: "transient",
      scope: "turn",
    });
    active.handle({ type: "retry_fallback_applied", from: "openai/gpt-5.4" });

    const notices = published.flatMap((e) =>
      e.type === "turn_item.updated" && e.turnItem.type === "system_notice"
        ? [{ id: e.turnItem.id, level: e.turnItem.level, message: e.turnItem.message }]
        : [],
    );
    expect(notices).toEqual([
      {
        id: "turn-1:fallback:1",
        level: "warning",
        message:
          "Switched from Gemini 4 Neon to claude-sonnet-4-6 (Anthropic) - the model's budget or usage limit is used up",
      },
      {
        id: "turn-1:fallback:2",
        level: "warning",
        message:
          "Switched from claude-sonnet-4-6 (Anthropic) to gpt-5.4 (OpenAI) - temporary provider error",
      },
    ]);
  });
});

describe("omo questions", () => {
  const session = {
    threadId: "thread-1",
    providerThreadId: "provider-thread-1",
    providerSessionId: "session-1",
  } as unknown as DialogSession;
  const question = (id: string, waitForAnswer: boolean) => ({
    type: "extension_ui_request",
    id,
    method: "question",
    waitForAnswer,
    questions: [{ id: "q1", header: "Sleep", question: "Sleep?", options: [{ label: "Yes" }] }],
  });

  function setup() {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const sent: Array<[string, Record<string, unknown>]> = [];
    const dialogs = dialogRouter(
      (e) => published.push(e),
      (id, response) => sent.push([id, response]),
      () => session,
    );
    const active = activeTurn(input, turn, (e) => published.push(e), dialogs, new Map());
    const requests = () =>
      published.flatMap((e) => (e.type === "runtime_request.updated" ? [e.runtimeRequest] : []));
    return { dialogs, active, sent, requests };
  }

  it("keeps a question asked without waiting open after the turn ends, outside the turn", () => {
    const { dialogs, active, requests } = setup();
    active.handle(question("ask-1", false));
    active.finish();
    expect(requests().map((r) => [r.providerTurnId, r.status])).toEqual([[null, "pending"]]);
    expect(dialogs.hasOpenQuestions()).toBe(true);
  });

  it("sends an answer given after the turn ended to OmO", () => {
    const { dialogs, active, sent, requests } = setup();
    active.handle(question("ask-1", false));
    active.finish();
    dialogs.answer({ requestId: requests()[0]!.id, answers: { q1: "Yes" } } as never);
    expect(sent).toEqual([["ask-1", { answers: { q1: { selected: ["Yes"] } } }]]);
    expect(requests().at(-1)?.status).toBe("resolved");
    expect(dialogs.hasOpenQuestions()).toBe(false);
  });

  it("marks a question OmO timed out as expired", () => {
    const { dialogs, active, requests } = setup();
    active.handle(question("ask-1", false));
    active.finish();
    dialogs.handle({ type: "question_resolved", id: "ask-1", outcome: "timed_out" });
    expect(requests().at(-1)?.status).toBe("expired");
  });

  it("still cancels a blocking question when its turn ends", () => {
    const { dialogs, active, requests } = setup();
    active.handle(question("ask-1", true));
    active.finish();
    expect(requests().map((r) => [r.providerTurnId, r.status])).toEqual([
      ["turn-1", "pending"],
      ["turn-1", "cancelled"],
    ]);
    expect(dialogs.hasOpenQuestions()).toBe(false);
  });
});

describe("omo compaction", () => {
  it("emits running and completed compaction items with token counts", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({ type: "compaction_start", reason: "manual" });
    active.handle({
      type: "compaction_end",
      reason: "manual",
      aborted: false,
      result: {
        summary: "Condensed history",
        tokensBefore: 120_000,
        estimatedTokensAfter: 18_000,
      },
    });
    active.finish();
    const items = published.flatMap((e) =>
      e.type === "turn_item.updated" && e.turnItem.type === "compaction" ? [e.turnItem] : [],
    );
    expect(items.map((item) => [item.status, item.beforeTokenCount, item.afterTokenCount])).toEqual(
      [
        ["running", undefined, undefined],
        ["completed", 120_000, 18_000],
      ],
    );
    expect(items[1]?.summary).toBe("Condensed history");
  });

  it("emits failed compaction item and propagates failure message", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({ type: "compaction_start", reason: "manual" });
    active.handle({
      type: "compaction_end",
      reason: "manual",
      aborted: false,
      result: null,
      errorMessage: "Nothing to compact (session too small)",
    });
    active.finish(false, true, "Nothing to compact (session too small)");
    const compaction = published.findLast(
      (e) => e.type === "turn_item.updated" && e.turnItem.type === "compaction",
    );
    expect(compaction?.type === "turn_item.updated" && compaction.turnItem.status).toBe("failed");
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.failure?.message).toBe(
      "Nothing to compact (session too small)",
    );
  });

  it("marks aborted compaction cancelled and finishes turn interrupted", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({ type: "compaction_start", reason: "manual" });
    active.handle({ type: "compaction_end", reason: "manual", aborted: true, result: null });
    active.finish();
    const compaction = published.findLast(
      (e) => e.type === "turn_item.updated" && e.turnItem.type === "compaction",
    );
    expect(compaction?.type === "turn_item.updated" && compaction.turnItem.status).toBe(
      "cancelled",
    );
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.status).toBe("interrupted");
  });
});

describe("omo transport exit reporting", () => {
  it("preserves the specific exit reason when finishing a broken turn", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.finish(true, false, "OmO RPC process exited (code 42). stderr: boom");
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.status).toBe("failed");
    expect(terminal?.type === "turn.terminal" && terminal.failure?.class).toBe("transport_error");
    expect(terminal?.type === "turn.terminal" && terminal.failure?.message).toBe(
      "OmO RPC process exited (code 42). stderr: boom",
    );
  });

  it("falls back to the default message when a broken turn has no reason", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.finish(true);
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.failure?.message).toBe(
      "OmO RPC process exited.",
    );
  });
});

describe("omo provider error surfacing", () => {
  it("surfaces OmO's errorMessage with structured failure hint, class, code, and retryable flag", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({
      type: "agent_end",
      messages: [
        {
          role: "assistant",
          stopReason: "error",
          errorMessage: "429 Too Many Requests: rate_limit_error",
          content: [],
        },
      ],
      willRetry: false,
      failure: {
        category: "rate_limit",
        provider: "anthropic",
        model: "claude-opus-5-5",
        httpStatus: 429,
        code: "rate_limit_error",
        reason: "the provider is rate limiting requests",
        action: "retry later or set a fallback model",
      },
    });
    active.finish();
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.status).toBe("failed");
    expect(terminal?.type === "turn.terminal" && terminal.failure).toEqual({
      class: "usage_limit",
      message:
        "429 Too Many Requests: rate_limit_error\nThe provider is rate limiting requests. Retry later or set a fallback model.",
      code: "rate_limit_error",
      retryable: true,
    });
  });

  it("omits the generic unknown reason when OmO already gave a real errorMessage", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({
      type: "agent_end",
      messages: [
        {
          role: "assistant",
          stopReason: "error",
          errorMessage: "Provider stream stalled after 90000ms",
          content: [],
        },
      ],
      willRetry: false,
      failure: {
        category: "unknown",
        reason: "the provider returned an unexpected error",
        action: "send the message again; if it repeats, choose another model",
      },
    });
    active.finish();
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.failure?.message).toBe(
      "Provider stream stalled after 90000ms\nSend the message again; if it repeats, choose another model.",
    );
    expect(terminal?.type === "turn.terminal" && terminal.failure?.class).toBe("provider_error");
  });

  it("includes every failed rung when retry_fallback_exhausted fires", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({
      type: "retry_fallback_exhausted",
      chainKey: "google/gemini-4-neon",
      lastError: "503 Service Unavailable",
      failures: [
        { model: "google/gemini-4-neon", reason: "billing", error: "400 quota exceeded" },
        { model: "google/gemini-4-carbon", reason: "transient", error: "503 Service Unavailable" },
      ],
    });
    active.handle({
      type: "agent_end",
      messages: [
        {
          role: "assistant",
          stopReason: "error",
          errorMessage: "503 Service Unavailable",
          content: [],
        },
      ],
      willRetry: false,
      failure: {
        category: "provider_unavailable",
        reason: "the provider is temporarily unavailable",
        action: "retry or switch provider",
      },
    });
    active.finish();
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.failure?.message).toBe(
      "All fallback models failed for Gemini 4 Neon (Google):\n- Gemini 4 Neon (Google): 400 quota exceeded\n- gemini-4-carbon (Google): 503 Service Unavailable\nThe provider is temporarily unavailable. Retry or switch provider.",
    );
    expect(terminal?.type === "turn.terminal" && terminal.failure?.retryable).toBe(true);
  });

  it("falls back to auto_retry_end finalError and message_end errorMessage when agent_end omits errorMessage", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({
      type: "auto_retry_end",
      success: false,
      attempt: 3,
      finalError: "529 overloaded_error: Overloaded",
    });
    active.handle({
      type: "agent_end",
      messages: [{ role: "assistant", stopReason: "error", content: [] }],
      willRetry: false,
    });
    active.finish();
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.failure?.message).toBe(
      "529 overloaded_error: Overloaded",
    );
  });

  it("clears transient error state when a subsequent retry succeeds", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({
      type: "agent_end",
      messages: [
        { role: "assistant", stopReason: "error", errorMessage: "529 Overloaded", content: [] },
      ],
      willRetry: true,
    });
    active.handle({ type: "auto_retry_end", success: true, attempt: 2 });
    active.handle({
      type: "agent_end",
      messages: [
        { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "Recovered." }] },
      ],
      willRetry: false,
    });
    active.finish();
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    expect(terminal?.type === "turn.terminal" && terminal.status).toBe("completed");
    expect(terminal?.type === "turn.terminal" && terminal.failure).toBeNull();
  });

  it("clamps oversized OmO error messages to the 4096-character contract limit", () => {
    const published: Adapter.ProviderAdapterV2Event[] = [];
    const active = activeTurn(input, turn, (e) => published.push(e), noDialogs, new Map());
    active.handle({
      type: "agent_end",
      messages: [
        {
          role: "assistant",
          stopReason: "error",
          errorMessage: "X".repeat(5_000),
          content: [],
        },
      ],
      willRetry: false,
    });
    active.finish();
    const terminal = published.findLast((e) => e.type === "turn.terminal");
    const msg = terminal?.type === "turn.terminal" ? terminal.failure?.message : "";
    expect(msg?.length).toBe(4_096);
    expect(msg?.endsWith("...")).toBe(true);
  });
});
