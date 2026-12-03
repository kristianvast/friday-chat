import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";
import type * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import { describe, expect, it } from "vite-plus/test";
import { activeTurn } from "./activeTurn.ts";

const input = {
  threadId: "thread-1",
  runId: "run-1",
  rootNodeId: "node-1",
  runOrdinal: 1,
  providerThread: { id: "provider-thread-1", providerInstanceId: "omo" },
} as unknown as Adapter.ProviderAdapterV2TurnInput;
const turn = { id: "turn-1", providerThreadId: "provider-thread-1" } as OrchestrationV2ProviderTurn;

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
  const active = activeTurn(
    input,
    turn,
    (e) => published.push(e),
    () => {},
  );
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
