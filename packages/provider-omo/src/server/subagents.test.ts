import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  MessageId,
  NodeId,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";

import { defaultOmoSettings, OmoAdapterV2Driver } from "./adapter.ts";

const layer = Layer.mergeAll(
  NodeServices.layer,
  McpProviderSessions.layer,
  TestProviderHost.layer().pipe(Layer.provide(NodeServices.layer)),
);

const INSTANCE_ID = ProviderInstanceId.make("omo");
const PARENT_ID = ThreadId.make("thread-omo-parent");

const FAKE_OMO_SUBAGENT = `
import * as fs from "node:fs";
import * as path from "node:path";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const cwd = process.cwd();
const taskId = "st_worker_1";
const childDir = path.join(cwd, ".omo", "senpi-task", "children", taskId, "sessions", taskId);
const childFile = path.join(childDir, "2026-12-08T10-00-00.000Z_child.jsonl");
const logFile = path.join(cwd, "rpc-log.jsonl");
let status = "running";
let updatedAt = "2026-12-08T10:00:00.000Z";
let finalResponse = undefined;

const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
const appendChild = (entry) => {
  fs.mkdirSync(childDir, { recursive: true });
  fs.appendFileSync(childFile, JSON.stringify(entry) + "\\n");
};
const emitTasks = () => {
  emit({
    type: "extension_event",
    name: "omo.task.updated",
    data: {
      tasks: [
        {
          task_id: taskId,
          task_summary: "Audit subagent timeline",
          category: "deep-low",
          prompt: "Inspect the timeline code",
          status,
          updated_at: updatedAt,
          effective_model: { provider: "anthropic", model_id: "claude-sonnet-4" },
          ...(finalResponse ? { final_response: finalResponse } : {}),
        },
      ],
    },
  });
};

for await (const line of createInterface({ input: process.stdin })) {
  const cmd = JSON.parse(line);
  fs.appendFileSync(logFile, JSON.stringify(cmd) + "\\n");
  if (cmd.type === "get_state") {
    emit({
      id: cmd.id,
      type: "response",
      success: true,
      data: {
        sessionFile: path.join(cwd, "parent.jsonl"),
        effectivePermissionPreset: flag("--permission-preset"),
      },
    });
    continue;
  }
  if (cmd.type === "get_entries") {
    emit({ id: cmd.id, type: "response", success: true, data: { leafId: null } });
    continue;
  }
  if (cmd.type === "prompt") {
    emit({ id: cmd.id, type: "response", success: true, data: {} });
    appendChild({
      type: "message",
      id: "u1",
      timestamp: "2026-12-08T10:00:01.000Z",
      message: { role: "user", content: [{ type: "text", text: "Inspect the timeline code" }] },
    });
    appendChild({
      type: "message",
      id: "a1",
      timestamp: "2026-12-08T10:00:02.000Z",
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Checking timeline files" },
          {
            type: "toolCall",
            id: "tc_1",
            name: "bash",
            arguments: { command: "echo ok", summary: "Run echo" },
          },
        ],
      },
    });
    appendChild({
      type: "message",
      id: "tr1",
      timestamp: "2026-12-08T10:00:03.000Z",
      message: {
        role: "toolResult",
        toolCallId: "tc_1",
        toolName: "bash",
        isError: false,
        content: [{ type: "text", text: "ok\\n" }],
        details: { exitCode: 0 },
      },
    });
    appendChild({
      type: "message",
      id: "a2",
      timestamp: "2026-12-08T10:00:04.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "Initial audit done." }] },
    });
    emitTasks();
    status = "completed";
    updatedAt = "2026-12-08T10:00:05.000Z";
    finalResponse = "Initial audit done.";
    emitTasks();
    emit({ type: "agent_settled" });
    continue;
  }
  if (cmd.type === "extension_request" && cmd.name === "omo.task.send") {
    const msg = cmd.data?.message ?? "";
    if (msg === "FAIL_SEND") {
      emit({
        id: cmd.id,
        type: "response",
        success: true,
        data: { kind: "not_continuable", task_id: taskId, reason: "Child cannot be resumed." },
      });
      continue;
    }
    if (msg === "STAY_RUNNING") {
      status = "running";
      updatedAt = "2026-12-08T10:00:09.000Z";
      emit({
        id: cmd.id,
        type: "response",
        success: true,
        data: { kind: "revived", task_id: taskId, run_epoch: 3 },
      });
      emitTasks();
      continue;
    }
    if (msg === "STEER_NOTE") {
      emit({
        id: cmd.id,
        type: "response",
        success: true,
        data: { kind: "steered", task_id: taskId, status: "running", delivered: "steer" },
      });
      continue;
    }
    status = "running";
    updatedAt = "2026-12-08T10:00:06.000Z";
    emit({
      id: cmd.id,
      type: "response",
      success: true,
      data: { kind: "revived", task_id: taskId, run_epoch: 2 },
    });
    emitTasks();
    appendChild({
      type: "message",
      id: "u2",
      timestamp: "2026-12-08T10:00:07.000Z",
      message: { role: "user", content: [{ type: "text", text: msg }] },
    });
    appendChild({
      type: "message",
      id: "a3",
      timestamp: "2026-12-08T10:00:08.000Z",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "Follow-up reply: " + msg }],
      },
    });
    status = "completed";
    updatedAt = "2026-12-08T10:00:08.500Z";
    finalResponse = "Follow-up reply: " + msg;
    emitTasks();
    continue;
  }
  if (cmd.type === "extension_request" && cmd.name === "omo.task.cancel") {
    status = "cancelled";
    updatedAt = "2026-12-08T10:00:10.000Z";
    emit({
      id: cmd.id,
      type: "response",
      success: true,
      data: { kind: "cancelled", task_id: taskId, previous_status: "running", status: "cancelled" },
    });
    emitTasks();
    continue;
  }
  emit({ id: cmd.id, type: "response", success: true, data: {} });
}
`;

function makeAppThread(
  id: ThreadId,
  title: string,
  now: DateTime.Utc,
  activeProviderThreadId: OrchestrationV2ProviderThread["id"] | null = null,
): OrchestrationV2AppThread {
  return {
    createdBy: "user",
    creationSource: "web",
    id,
    projectId: "project:fixture:omo" as OrchestrationV2AppThread["projectId"],
    title,
    providerInstanceId: INSTANCE_ID,
    modelSelection: { instanceId: INSTANCE_ID, model: "default" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: id,
    },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

it.live(
  "projects OmO subagents to child threads, tails child JSONL, and supports messaging, steering, and stopping via RPC",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-subagent-" });
      const taskStateDir = path.join(dir, ".omo", "senpi-task");
      yield* fs.makeDirectory(taskStateDir, { recursive: true });
      yield* fs.writeFileString(path.join(taskStateDir, ".in-project"), "1");
      const binaryPath = writeFakeCli({
        directory: dir,
        name: "omo",
        source: FAKE_OMO_SUBAGENT,
      });
      const adapter = yield* OmoAdapterV2Driver.create({
        instanceId: INSTANCE_ID,
        displayName: undefined,
        enabled: true,
        environment: [],
        config: { ...defaultOmoSettings(), binaryPath },
      });
      const caps = yield* adapter.getCapabilities();
      assert.strictEqual(caps.subagents.exposesSubagentThreadIds, true);
      assert.strictEqual(caps.subagents.canCloseSubagents, true);
      assert.strictEqual(caps.subagents.canMessageSubagents, true);

      const runtimePolicy = ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: dir,
      });
      const modelSelection = { instanceId: INSTANCE_ID, model: "default" };
      const runtime = yield* adapter.openSession({
        threadId: PARENT_ID,
        providerSessionId: ProviderSessionId.make("provider-session-omo-subagent"),
        modelSelection,
        runtimePolicy,
      });

      const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
      const collector = yield* Stream.runForEach(runtime.events, (e) =>
        Queue.offer(events, e),
      ).pipe(Effect.forkScoped);

      const parentProviderThread = yield* runtime.ensureThread({
        threadId: PARENT_ID,
        modelSelection,
        runtimePolicy,
      });

      const stamp = yield* DateTime.now;
      const parentRunId = RunId.make("run:parent:1");
      const parentAppThread = makeAppThread(
        PARENT_ID,
        "Parent task",
        stamp,
        parentProviderThread.id,
      );
      yield* runtime.startTurn({
        appThread: parentAppThread,
        threadId: PARENT_ID,
        runId: parentRunId,
        runOrdinal: 1,
        providerTurnOrdinal: 1,
        attemptId: RunAttemptId.make(`run-attempt:${parentRunId}:1`),
        rootNodeId: NodeId.make(`node:${parentRunId}:root`),
        providerThread: parentProviderThread,
        modelSelection,
        runtimePolicy,
        message: {
          messageId: MessageId.make("msg-parent-1"),
          createdBy: "user",
          creationSource: "web",
          text: "Spawn a subagent",
          attachments: [],
        },
      });

      const collected: ProviderAdapter.ProviderAdapterV2Event[] = [];
      const takeUntil = (
        predicate: (items: ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event>) => boolean,
      ) =>
        Effect.gen(function* () {
          while (!predicate(collected)) {
            const next = yield* Queue.take(events);
            collected.push(next);
          }
        }).pipe(Effect.timeout("5 seconds"));

      yield* takeUntil((list) =>
        list.some(
          (e) => e.type === "turn.terminal" && e.providerThreadId === parentProviderThread.id,
        ),
      );

      const createdChildEvent = collected.find(
        (e): e is Extract<ProviderAdapter.ProviderAdapterV2Event, { type: "app_thread.created" }> =>
          e.type === "app_thread.created",
      );
      assert.isDefined(createdChildEvent);
      const childAppThread = createdChildEvent.appThread;
      assert.strictEqual(childAppThread.lineage.parentThreadId, PARENT_ID);
      assert.strictEqual(childAppThread.lineage.relationshipToParent, "subagent");
      assert.strictEqual(childAppThread.creationSource, "provider");

      const subagentUpdates = collected.filter(
        (e): e is Extract<ProviderAdapter.ProviderAdapterV2Event, { type: "subagent.updated" }> =>
          e.type === "subagent.updated",
      );
      assert.isAbove(subagentUpdates.length, 0);
      assert.strictEqual(subagentUpdates.at(-1)?.subagent.childThreadId, childAppThread.id);
      assert.strictEqual(subagentUpdates.at(-1)?.subagent.status, "completed");

      const childItems = collected.filter(
        (e): e is Extract<ProviderAdapter.ProviderAdapterV2Event, { type: "turn_item.updated" }> =>
          e.type === "turn_item.updated" && e.turnItem.threadId === childAppThread.id,
      );
      assert.isTrue(
        childItems.some(
          (e) => e.turnItem.type === "reasoning" && e.turnItem.text === "Checking timeline files",
        ),
      );
      assert.isTrue(
        childItems.some(
          (e) =>
            e.turnItem.type === "command_execution" &&
            e.turnItem.status === "completed" &&
            e.turnItem.exitCode === 0 &&
            e.turnItem.output === "ok\n",
        ),
      );
      assert.isTrue(
        childItems.some(
          (e) =>
            e.turnItem.type === "assistant_message" && e.turnItem.text === "Initial audit done.",
        ),
      );
      const initialUserMessages = childItems.filter(
        (e) =>
          e.turnItem.type === "user_message" && e.turnItem.text === "Inspect the timeline code",
      );
      assert.strictEqual(initialUserMessages.length, 1);

      const childProviderThreadEvent = collected.findLast(
        (
          e,
        ): e is Extract<
          ProviderAdapter.ProviderAdapterV2Event,
          { type: "provider_thread.updated" }
        > =>
          e.type === "provider_thread.updated" &&
          e.providerThread.appThreadId === childAppThread.id,
      );
      assert.isDefined(childProviderThreadEvent);
      const childProviderThread = childProviderThreadEvent.providerThread;

      const ensuredChild = yield* runtime.ensureThread({
        threadId: childAppThread.id,
        modelSelection,
        runtimePolicy,
        existingProviderThread: childProviderThread,
      });
      assert.strictEqual(ensuredChild.id, childProviderThread.id);

      const childRun1 = RunId.make("run:child:1");
      yield* runtime.startTurn({
        appThread: childAppThread,
        threadId: childAppThread.id,
        runId: childRun1,
        runOrdinal: 1,
        providerTurnOrdinal: 2,
        attemptId: RunAttemptId.make(`run-attempt:${childRun1}:1`),
        rootNodeId: NodeId.make(`node:${childRun1}:root`),
        providerThread: childProviderThread,
        modelSelection,
        runtimePolicy,
        message: {
          messageId: MessageId.make("msg-child-1"),
          createdBy: "user",
          creationSource: "web",
          text: "Check edge cases",
          attachments: [],
        },
      });

      yield* takeUntil((list) =>
        list.some(
          (e) =>
            e.type === "turn.terminal" &&
            e.providerThreadId === childProviderThread.id &&
            e.runOrdinal === 1,
        ),
      );
      const terminal1 = collected.find(
        (e): e is Extract<ProviderAdapter.ProviderAdapterV2Event, { type: "turn.terminal" }> =>
          e.type === "turn.terminal" &&
          e.providerThreadId === childProviderThread.id &&
          e.runOrdinal === 1,
      );
      assert.strictEqual(terminal1?.status, "completed");
      assert.isTrue(
        collected.some(
          (e) =>
            e.type === "turn_item.updated" &&
            e.turnItem.threadId === childAppThread.id &&
            e.turnItem.runId === childRun1 &&
            e.turnItem.type === "assistant_message" &&
            e.turnItem.text === "Follow-up reply: Check edge cases",
        ),
      );

      const childRunFail = RunId.make("run:child:fail");
      yield* runtime.startTurn({
        appThread: childAppThread,
        threadId: childAppThread.id,
        runId: childRunFail,
        runOrdinal: 2,
        providerTurnOrdinal: 3,
        attemptId: RunAttemptId.make(`run-attempt:${childRunFail}:1`),
        rootNodeId: NodeId.make(`node:${childRunFail}:root`),
        providerThread: childProviderThread,
        modelSelection,
        runtimePolicy,
        message: {
          messageId: MessageId.make("msg-child-fail"),
          createdBy: "user",
          creationSource: "web",
          text: "FAIL_SEND",
          attachments: [],
        },
      });
      yield* takeUntil((list) =>
        list.some(
          (e) =>
            e.type === "turn.terminal" &&
            e.providerThreadId === childProviderThread.id &&
            e.runOrdinal === 2,
        ),
      );
      const terminalFail = collected.find(
        (e): e is Extract<ProviderAdapter.ProviderAdapterV2Event, { type: "turn.terminal" }> =>
          e.type === "turn.terminal" &&
          e.providerThreadId === childProviderThread.id &&
          e.runOrdinal === 2,
      );
      assert.strictEqual(terminalFail?.status, "failed");
      assert.strictEqual(terminalFail?.failure?.message, "Child cannot be resumed.");

      const childRunStop = RunId.make("run:child:stop");
      const childRunStopAttempt = RunAttemptId.make(`run-attempt:${childRunStop}:1`);
      yield* runtime.startTurn({
        appThread: childAppThread,
        threadId: childAppThread.id,
        runId: childRunStop,
        runOrdinal: 3,
        providerTurnOrdinal: 4,
        attemptId: childRunStopAttempt,
        rootNodeId: NodeId.make(`node:${childRunStop}:root`),
        providerThread: childProviderThread,
        modelSelection,
        runtimePolicy,
        message: {
          messageId: MessageId.make("msg-child-running"),
          createdBy: "user",
          creationSource: "web",
          text: "STAY_RUNNING",
          attachments: [],
        },
      });

      yield* takeUntil((list) =>
        list.some(
          (e) =>
            e.type === "provider_turn.updated" &&
            e.providerTurn.runAttemptId === childRunStopAttempt,
        ),
      );
      const stopTurnStart = collected.findLast(
        (
          e,
        ): e is Extract<
          ProviderAdapter.ProviderAdapterV2Event,
          { type: "provider_turn.updated" }
        > =>
          e.type === "provider_turn.updated" && e.providerTurn.runAttemptId === childRunStopAttempt,
      );
      assert.isDefined(stopTurnStart);

      yield* runtime.steerTurn({
        threadId: childAppThread.id,
        runId: childRunStop,
        providerThread: childProviderThread,
        providerTurnId: stopTurnStart.providerTurn.id,
        message: {
          messageId: MessageId.make("msg-child-steer"),
          createdBy: "user",
          creationSource: "web",
          text: "STEER_NOTE",
          attachments: [],
        },
      });
      yield* takeUntil((list) =>
        list.some(
          (e) => e.type === "steer.updated" && e.messageId === MessageId.make("msg-child-steer"),
        ),
      );

      yield* runtime.interruptTurn({
        providerThread: childProviderThread,
        providerTurnId: stopTurnStart.providerTurn.id,
      });
      yield* takeUntil((list) =>
        list.some(
          (e) =>
            e.type === "turn.terminal" &&
            e.providerThreadId === childProviderThread.id &&
            e.runOrdinal === 3,
        ),
      );
      const terminalStop = collected.find(
        (e): e is Extract<ProviderAdapter.ProviderAdapterV2Event, { type: "turn.terminal" }> =>
          e.type === "turn.terminal" &&
          e.providerThreadId === childProviderThread.id &&
          e.runOrdinal === 3,
      );
      assert.strictEqual(terminalStop?.status, "interrupted");

      assert.isDefined(runtime.stopSubagent);
      const outcome = yield* runtime.stopSubagent({
        providerThread: parentProviderThread,
        nativeTaskId: "st_worker_1",
      });
      assert.isTrue(outcome !== undefined);
      if (outcome !== undefined) {
        assert.strictEqual(outcome.status, "cancelled");
      }

      yield* Fiber.interrupt(collector);
    }).pipe(Effect.provide(layer)),
);
