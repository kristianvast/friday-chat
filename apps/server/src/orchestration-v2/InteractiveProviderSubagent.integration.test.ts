// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import { OmoAdapterV2Driver } from "@t3tools/provider-omo/server";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";

import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const INSTANCE_ID = ProviderInstanceId.make("omo");
const MODEL_SELECTION = { instanceId: INSTANCE_ID, model: "default" };

const FAKE_OMO_INTEGRATION = `
import * as fs from "node:fs";
import * as path from "node:path";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const cwd = process.cwd();
const taskId = "st_int_1";
const childDir = path.join(cwd, ".omo", "senpi-task", "children", taskId, "sessions", taskId);
const childFile = path.join(childDir, "2026-12-08T11-00-00.000Z_child.jsonl");
let status = "running";
let updatedAt = "2026-12-08T11:00:00.000Z";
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
          task_summary: "Inspect server routing",
          prompt: "Check Orchestrator",
          status,
          updated_at: updatedAt,
          ...(finalResponse ? { final_response: finalResponse } : {}),
        },
      ],
    },
  });
};

for await (const line of createInterface({ input: process.stdin })) {
  const cmd = JSON.parse(line);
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
    const stayOpen = typeof cmd.message === "string" && cmd.message.includes("KEEP_INITIAL_RUNNING");
    appendChild({
      type: "message",
      id: "a1",
      timestamp: "2026-12-08T11:00:01.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "Subagent first answer." }] },
    });
    emitTasks();
    if (!stayOpen) {
      status = "completed";
      updatedAt = "2026-12-08T11:00:02.000Z";
      finalResponse = "Subagent first answer.";
      emitTasks();
    }
    emit({ type: "agent_settled" });
    continue;
  }
  if (cmd.type === "extension_request" && cmd.name === "omo.task.send") {
    const msg = cmd.data?.message ?? "";
    status = "running";
    updatedAt = "2026-12-08T11:00:03.000Z";
    emit({
      id: cmd.id,
      type: "response",
      success: true,
      data: { kind: "revived", task_id: taskId, run_epoch: 2 },
    });
    emitTasks();
    if (msg === "HOLD_OPEN") {
      continue;
    }
    appendChild({
      type: "message",
      id: "a2",
      timestamp: "2026-12-08T11:00:04.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "Subagent answered: " + msg }] },
    });
    status = "completed";
    updatedAt = "2026-12-08T11:00:05.000Z";
    finalResponse = "Subagent answered: " + msg;
    emitTasks();
    continue;
  }
  if (cmd.type === "extension_request" && cmd.name === "omo.task.cancel") {
    status = "cancelled";
    updatedAt = "2026-12-08T11:00:06.000Z";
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

it.live(
  "routes user messages and Stop on an OmO subagent child thread through its parent session",
  () =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("omo-interactive-subagent");
      NodeFS.mkdirSync(NodePath.join(cwd, ".omo", "senpi-task"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(cwd, ".omo", "senpi-task", ".in-project"), "1");
      const fs = yield* FileSystem.FileSystem;
      const binDir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-int-bin-" });
      const binaryPath = writeFakeCli({
        directory: binDir,
        name: "omo",
        source: FAKE_OMO_INTEGRATION,
      });

      const omoAdapter = yield* OmoAdapterV2Driver.create({
        instanceId: INSTANCE_ID,
        displayName: undefined,
        enabled: true,
        environment: [],
        config: { ...OmoAdapterV2Driver.defaultConfig(), binaryPath },
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            NodeServices.layer,
            McpProviderSessions.layer,
            TestProviderHost.layer().pipe(Layer.provide(NodeServices.layer)),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const parentThreadId = ThreadId.make("thread:omo-parent");
        const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
          orchestrator.streamDomainEvents.pipe(
            Stream.filter(predicate),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );

        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create-parent"),
          threadId: parentThreadId,
          projectId: ProjectId.make("project:omo-int"),
          title: "Parent OmO thread",
          modelSelection: MODEL_SELECTION,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });

        const parentDone = yield* watch(
          (event) =>
            event.type === "run.updated" &&
            event.threadId === parentThreadId &&
            event.payload.status === "completed",
        );

        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("msg-parent"),
          threadId: parentThreadId,
          messageId: MessageId.make("message:parent:1"),
          text: "Run a subagent",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(parentDone).pipe(Effect.timeout("10 seconds"));
        yield* worker.drain();

        const parentProjection = yield* orchestrator.getThreadRecords(parentThreadId, [
          "subagents",
        ]);
        const subagent = parentProjection.subagents.find(
          (candidate) => candidate.nativeTaskRef?.nativeId === "st_int_1",
        );
        assert.isDefined(subagent);
        assert.isNotNull(subagent.childThreadId);
        const childThreadId = subagent.childThreadId;

        const childDone = yield* watch(
          (event) =>
            event.type === "run.updated" &&
            event.threadId === childThreadId &&
            event.payload.status === "completed",
        );

        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("msg-child-1"),
          threadId: childThreadId,
          messageId: MessageId.make("message:child:1"),
          text: "Double check the edge case",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(childDone).pipe(Effect.timeout("10 seconds"));
        yield* worker.drain();

        const childAfterMessage = yield* orchestrator.getThreadRecords(childThreadId, ["messages"]);
        assert.isTrue(
          childAfterMessage.messages.some(
            (message) =>
              message.role === "assistant" &&
              message.text === "Subagent answered: Double check the edge case",
          ),
        );

        const childRunning = yield* watch(
          (event) =>
            event.type === "provider-turn.updated" &&
            event.threadId === childThreadId &&
            event.payload.status === "running",
        );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("msg-child-hold"),
          threadId: childThreadId,
          messageId: MessageId.make("message:child:2"),
          text: "HOLD_OPEN",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(childRunning).pipe(Effect.timeout("10 seconds"));

        const childInterrupted = yield* watch(
          (event) =>
            event.type === "run.updated" &&
            event.threadId === childThreadId &&
            (event.payload.status === "interrupted" || event.payload.status === "cancelled"),
        );
        yield* orchestrator.dispatch({
          type: "thread.stop",
          commandId: CommandId.make("stop-child"),
          threadId: childThreadId,
        });
        yield* worker.drain();
        yield* Fiber.join(childInterrupted).pipe(Effect.timeout("10 seconds"));
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerWithRegistry(
            { name: "omo-interactive-subagent" },
            ProviderAdapterRegistry.layerSingle(omoAdapter),
            { runEffectWorker: false },
          ),
        ),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.live(
  "stops a running parent-spawned OmO subagent when thread.stop targets the child thread before any user run",
  () =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("omo-stop-initial-subagent");
      NodeFS.mkdirSync(NodePath.join(cwd, ".omo", "senpi-task"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(cwd, ".omo", "senpi-task", ".in-project"), "1");
      const fs = yield* FileSystem.FileSystem;
      const binDir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-stop-bin-" });
      const binaryPath = writeFakeCli({
        directory: binDir,
        name: "omo",
        source: FAKE_OMO_INTEGRATION,
      });

      const omoAdapter = yield* OmoAdapterV2Driver.create({
        instanceId: INSTANCE_ID,
        displayName: undefined,
        enabled: true,
        environment: [],
        config: { ...OmoAdapterV2Driver.defaultConfig(), binaryPath },
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            NodeServices.layer,
            McpProviderSessions.layer,
            TestProviderHost.layer().pipe(Layer.provide(NodeServices.layer)),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const parentThreadId = ThreadId.make("thread:omo-parent-initial-stop");
        const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
          orchestrator.streamDomainEvents.pipe(
            Stream.filter(predicate),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );

        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create-parent-stop"),
          threadId: parentThreadId,
          projectId: ProjectId.make("project:omo-int-stop"),
          title: "Parent OmO thread",
          modelSelection: MODEL_SELECTION,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });

        const subagentRunning = yield* watch(
          (event) =>
            event.type === "subagent.updated" &&
            event.threadId === parentThreadId &&
            event.payload.status === "running" &&
            event.payload.childThreadId !== null,
        );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("msg-parent-keep-open"),
          threadId: parentThreadId,
          messageId: MessageId.make("message:parent:keep-open"),
          text: "KEEP_INITIAL_RUNNING",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(subagentRunning).pipe(Effect.timeout("10 seconds"));

        const parentBefore = yield* orchestrator.getThreadRecords(parentThreadId, ["subagents"]);
        const runningSubagent = parentBefore.subagents.find(
          (candidate) => candidate.nativeTaskRef?.nativeId === "st_int_1",
        );
        assert.isDefined(runningSubagent);
        assert.isNotNull(runningSubagent.childThreadId);
        const childThreadId = runningSubagent.childThreadId;

        const subagentCancelled = yield* watch(
          (event) =>
            event.type === "subagent.updated" &&
            event.threadId === parentThreadId &&
            event.payload.id === runningSubagent.id &&
            event.payload.status === "cancelled",
        );
        yield* orchestrator.dispatch({
          type: "thread.stop",
          commandId: CommandId.make("stop-initial-child"),
          threadId: childThreadId,
        });
        yield* worker.drain();
        yield* Fiber.join(subagentCancelled).pipe(Effect.timeout("10 seconds"));
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerWithRegistry(
            { name: "omo-stop-initial-subagent" },
            ProviderAdapterRegistry.layerSingle(omoAdapter),
            { runEffectWorker: false },
          ),
        ),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);
