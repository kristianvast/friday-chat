import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  RunId,
  ThreadId,
  type OrchestrationV2RuntimeRequest,
} from "@t3tools/contracts";

import { dialogRouter } from "./dialogs.ts";
import type { TurnContext } from "./turn.ts";

const THREAD_ID = ThreadId.make("thread:omo:dialogs");
const PROVIDER_THREAD_ID = ProviderThreadId.make("provider-thread:omo:dialogs");
const PROVIDER_SESSION_ID = ProviderSessionId.make("provider-session:omo:dialogs");

function makeTurnContext(): TurnContext {
  const startedAt = DateTime.makeUnsafe("2026-12-05T00:00:00.000Z");
  return {
    input: {
      rootNodeId: NodeId.make("node:root"),
      providerThread: {
        providerSessionId: PROVIDER_SESSION_ID,
      },
    },
    base: (suffix: string) => ({
      id: `item:${suffix}`,
      threadId: THREAD_ID,
      runId: RunId.make("run:1"),
      nodeId: NodeId.make(`node:${suffix}`),
      providerThreadId: PROVIDER_THREAD_ID,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      startedAt,
      updatedAt: startedAt,
      completedAt: null,
    }),
  } as unknown as TurnContext;
}

describe("provider-omo dialogs", () => {
  it("sets supportsFeedback on question requests and maps partial answers + feedback to comment", () => {
    const requests: OrchestrationV2RuntimeRequest[] = [];
    const sent: Array<{ id: string; response: Record<string, unknown> }> = [];
    const router = dialogRouter(
      (event) => {
        if (event.type === "runtime_request.updated") requests.push(event.runtimeRequest);
      },
      (id, response) => sent.push({ id, response }),
      () => ({
        threadId: THREAD_ID,
        providerThreadId: PROVIDER_THREAD_ID,
        providerSessionId: PROVIDER_SESSION_ID,
      }),
    );

    router.handle(
      {
        type: "extension_ui_request",
        id: "q-1",
        method: "question",
        title: "Clarify scope",
        questions: [
          {
            id: "target",
            header: "Target",
            question: "Which surface?",
            options: [{ label: "Web" }, { label: "Mobile" }],
          },
          {
            id: "style",
            header: "Style",
            question: "Preferred style?",
            options: [{ label: "Compact" }],
          },
        ],
      },
      makeTurnContext(),
    );

    const pending = requests.at(-1);
    expect(pending?.kind).toBe("user_input");
    expect(pending?.responseCapability).toEqual({
      type: "live",
      providerSessionId: PROVIDER_SESSION_ID,
      supportsFeedback: true,
    });

    router.answer({
      requestId: pending!.id,
      answers: { target: "Web" },
      feedback: "Please keep the card slim.",
    });

    expect(sent).toEqual([
      {
        id: "q-1",
        response: {
          answers: { target: { selected: ["Web"] } },
          comment: "Please keep the card slim.",
        },
      },
    ]);
  });

  it("allows comment-only submission on question requests and keeps supportsFeedback off other dialogs", () => {
    const requests: OrchestrationV2RuntimeRequest[] = [];
    const sent: Array<{ id: string; response: Record<string, unknown> }> = [];
    const router = dialogRouter(
      (event) => {
        if (event.type === "runtime_request.updated") requests.push(event.runtimeRequest);
      },
      (id, response) => sent.push({ id, response }),
      () => undefined,
    );

    const ctx = makeTurnContext();
    router.handle(
      {
        type: "extension_ui_request",
        id: "select-1",
        method: "select",
        title: "Pick one",
        options: ["A", "B"],
      },
      ctx,
    );
    expect(requests.at(-1)?.responseCapability).toEqual({
      type: "live",
      providerSessionId: PROVIDER_SESSION_ID,
    });

    router.handle(
      {
        type: "extension_ui_request",
        id: "q-2",
        method: "question",
        questions: [
          {
            id: "q",
            header: "Confirm",
            question: "Proceed?",
            options: [{ label: "Yes" }],
          },
        ],
      },
      ctx,
    );
    const questionRequest = requests.at(-1)!;
    router.answer({
      requestId: questionRequest.id,
      answers: {},
      feedback: "Let's try a different approach instead.",
    });

    expect(sent).toEqual([
      {
        id: "q-2",
        response: {
          answers: {},
          comment: "Let's try a different approach instead.",
        },
      },
    ]);
  });
});
