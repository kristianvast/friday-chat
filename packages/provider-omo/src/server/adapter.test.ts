import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  NodeId,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  ThreadId,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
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

const FAKE_OMO = `
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
let sessionFile = flag("--session") ?? "/fake/sessions/parent.jsonl";
const reply = (cmd) => {
  if (cmd.type === "get_state")
    return { sessionFile, effectivePermissionPreset: flag("--permission-preset") };
  if (cmd.type === "clone") sessionFile = "/fake/sessions/side.jsonl";
  if (cmd.type === "switch_session") sessionFile = cmd.sessionPath;
  if (cmd.type === "get_entries") return { leafId: null };
  return {};
};
for await (const line of createInterface({ input: process.stdin })) {
  const cmd = JSON.parse(line);
  process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: reply(cmd) }) + "\\n");
}
`;

const INSTANCE_ID = ProviderInstanceId.make("omo");
const PARENT_ID = ThreadId.make("thread-omo-parent");
const SIDE_ID = ThreadId.make("thread-omo-side");

it.live("starts a turn on a forked session under the orchestrator's own provider thread id", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-fork-" });
    const binaryPath = writeFakeCli({ directory: dir, name: "omo", source: FAKE_OMO });
    const adapter = yield* OmoAdapterV2Driver.create({
      instanceId: INSTANCE_ID,
      displayName: undefined,
      enabled: true,
      environment: [],
      config: { ...defaultOmoSettings(), binaryPath },
    });
    const runtimePolicy = ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
      runtimeMode: "full-access",
      interactionMode: "default",
      cwd: dir,
    });
    const modelSelection = { instanceId: INSTANCE_ID, model: "default" };
    const runtime = yield* adapter.openSession({
      threadId: SIDE_ID,
      providerSessionId: ProviderSessionId.make("provider-session-omo-side"),
      modelSelection,
      runtimePolicy,
    });
    const parent = yield* runtime.ensureThread({
      threadId: PARENT_ID,
      modelSelection,
      runtimePolicy,
    });
    const fork = yield* runtime.forkThread({
      sourceProviderThread: parent,
      targetThreadId: SIDE_ID,
      modelSelection,
      runtimePolicy,
    });
    assert.strictEqual(fork.nativeThreadRef?.nativeId, "/fake/sessions/side.jsonl");

    const now = yield* DateTime.now;
    const runId = RunId.make("run:thread-omo-side:1");
    yield* runtime.startTurn({
      appThread: {
        createdBy: "user",
        creationSource: "web",
        id: SIDE_ID,
        projectId: "project:fixture:omo" as OrchestrationV2AppThread["projectId"],
        title: "Side chat",
        providerInstanceId: INSTANCE_ID,
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage: {
          parentThreadId: PARENT_ID,
          relationshipToParent: null,
          rootThreadId: PARENT_ID,
          sideChat: true,
        },
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      },
      threadId: SIDE_ID,
      runId,
      runOrdinal: 1,
      providerTurnOrdinal: 1,
      attemptId: RunAttemptId.make(`run-attempt:${runId}:1`),
      rootNodeId: NodeId.make(`node:${runId}:root`),
      providerThread: { ...fork, id: ProviderThreadId.make("provider-thread:side-chat-row") },
      message: {
        messageId: "message:thread-omo-side:1" as never,
        text: "Quick side question",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
      },
      modelSelection,
      runtimePolicy,
    });
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

const FAKE_OMO_COMPACT = `
import { createInterface } from "node:readline";
import * as fs from "node:fs";
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const logFile = process.env.FAKE_OMO_LOG;
let sessionFile = flag("--session") ?? "/fake/sessions/compact.jsonl";
for await (const line of createInterface({ input: process.stdin })) {
  const cmd = JSON.parse(line);
  if (logFile) fs.appendFileSync(logFile, JSON.stringify(cmd) + "\\n");
  if (cmd.type === "get_state") {
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: { sessionFile, effectivePermissionPreset: flag("--permission-preset"), model: { contextWindow: 200000 }, contextUsage: { tokens: 120000, contextWindow: 200000 } } }) + "\\n");
  } else if (cmd.type === "get_entries") {
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: { leafId: "leaf-after-compact" } }) + "\\n");
  } else if (cmd.type === "compact") {
    process.stdout.write(JSON.stringify({ type: "compaction_start", reason: "manual" }) + "\\n");
    if (cmd.customInstructions === "fail-me") {
      process.stdout.write(JSON.stringify({ type: "compaction_end", reason: "manual", aborted: false, result: null, errorMessage: "Nothing to compact (session too small)" }) + "\\n");
      process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", command: "compact", success: false, error: "Nothing to compact (session too small)" }) + "\\n");
    } else {
      const result = { summary: cmd.customInstructions ? "Compacted: " + cmd.customInstructions : "Compacted", tokensBefore: 120000, estimatedTokensAfter: 18000 };
      process.stdout.write(JSON.stringify({ type: "compaction_end", reason: "manual", aborted: false, result }) + "\\n");
      process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", command: "compact", success: true, data: result }) + "\\n");
    }
  } else {
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: {} }) + "\\n");
  }
}
`;

it.live(
  "compacts via RPC compact command on compactThread and /compact with instructions, and recovers from failure",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-compact-" });
      const logPath = `${dir}/commands.ndjson`;
      const binaryPath = writeFakeCli({ directory: dir, name: "omo", source: FAKE_OMO_COMPACT });
      const adapter = yield* OmoAdapterV2Driver.create({
        instanceId: INSTANCE_ID,
        displayName: undefined,
        enabled: true,
        environment: [{ name: "FAKE_OMO_LOG", value: logPath, sensitive: false }],
        config: { ...defaultOmoSettings(), binaryPath },
      });
      const runtimePolicy = ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: dir,
      });
      const modelSelection = { instanceId: INSTANCE_ID, model: "default" };
      const runtime = yield* adapter.openSession({
        threadId: PARENT_ID,
        providerSessionId: ProviderSessionId.make("provider-session-omo-compact"),
        modelSelection,
        runtimePolicy,
      });
      assert.isDefined(runtime.compactThread);
      const providerThread = yield* runtime.ensureThread({
        threadId: PARENT_ID,
        modelSelection,
        runtimePolicy,
      });

      const events: ProviderAdapter.ProviderAdapterV2Event[] = [];
      const terminalEvents =
        yield* Queue.unbounded<
          Extract<ProviderAdapter.ProviderAdapterV2Event, { type: "turn.terminal" }>
        >();
      const eventFiber = yield* runtime.events.pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            events.push(event);
            if (event.type === "turn.terminal") {
              yield* Queue.offer(terminalEvents, event);
            }
          }),
        ),
        Effect.forkChild,
      );

      const makeTurnInput = (ordinal: number, text: string) => {
        const createdAt = DateTime.makeUnsafe("2026-12-07T21:00:00.000Z");
        const runId = RunId.make(`run:compact:${ordinal}`);
        return {
          appThread: {
            createdBy: "user" as const,
            creationSource: "web" as const,
            id: PARENT_ID,
            projectId: "project:fixture:omo" as OrchestrationV2AppThread["projectId"],
            title: "Compact test",
            providerInstanceId: INSTANCE_ID,
            modelSelection,
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            branch: null,
            worktreePath: null,
            activeProviderThreadId: null,
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: PARENT_ID,
            },
            forkedFrom: null,
            createdAt,
            updatedAt: createdAt,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
          threadId: PARENT_ID,
          runId,
          runOrdinal: ordinal,
          providerTurnOrdinal: ordinal,
          attemptId: RunAttemptId.make(`run-attempt:${runId}:1`),
          rootNodeId: NodeId.make(`node:${runId}:root`),
          providerThread,
          message: {
            messageId: `message:compact:${ordinal}` as never,
            text,
            attachments: [],
            createdBy: "user" as const,
            creationSource: "web" as const,
          },
          modelSelection,
          runtimePolicy,
        };
      };

      const nextTerminal = () => Queue.take(terminalEvents).pipe(Effect.timeout("5 seconds"));

      // 1. compactThread sends bare { type: "compact" } and completes with token counts
      yield* runtime.compactThread!(makeTurnInput(1, "/compact"));
      const firstTerminal = yield* nextTerminal();

      // 2. /compact with custom instructions sends customInstructions
      yield* runtime.startTurn(makeTurnInput(2, "/compact focus on tests"));
      const secondTerminal = yield* nextTerminal();

      // 3. failed compaction reports error and releases current turn cleanly
      yield* runtime.startTurn(makeTurnInput(3, "/compact fail-me"));
      const thirdTerminal = yield* nextTerminal();

      yield* Fiber.interrupt(eventFiber);

      assert.strictEqual(firstTerminal.status, "completed");
      assert.strictEqual(secondTerminal.status, "completed");
      assert.strictEqual(thirdTerminal.status, "failed");
      assert.strictEqual(thirdTerminal.failure?.message, "Nothing to compact (session too small)");

      const completedCompactions = events.filter(
        (e) =>
          e.type === "turn_item.updated" &&
          e.turnItem.type === "compaction" &&
          e.turnItem.status === "completed",
      );
      assert.strictEqual(completedCompactions.length, 2);
      if (
        completedCompactions[0]?.type === "turn_item.updated" &&
        completedCompactions[0].turnItem.type === "compaction"
      ) {
        assert.strictEqual(completedCompactions[0].turnItem.beforeTokenCount, 120000);
        assert.strictEqual(completedCompactions[0].turnItem.afterTokenCount, 18000);
      }

      const sent = (yield* fs.readFileString(logPath))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const compactCalls = sent.filter((c) => c["type"] === "compact");
      assert.deepEqual(
        compactCalls.map(({ id: _id, ...rest }) => rest),
        [
          { type: "compact" },
          { type: "compact", customInstructions: "focus on tests" },
          { type: "compact", customInstructions: "fail-me" },
        ],
      );
      assert.strictEqual(
        sent.some((c) => c["type"] === "prompt"),
        false,
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live(
  "reports expected and actual permission presets with an update hint when OmO omits or mismatches effectivePermissionPreset",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-preset-mismatch-" });
      const oldOmo = writeFakeCli({
        directory: dir,
        name: "omo",
        source: `
import { createInterface } from "node:readline";
for await (const line of createInterface({ input: process.stdin })) {
  const cmd = JSON.parse(line);
  if (cmd.type === "get_state") {
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: { sessionFile: "/fake/s.jsonl" } }) + "\\n");
  }
}
`,
      });
      const adapter = yield* OmoAdapterV2Driver.create({
        instanceId: INSTANCE_ID,
        displayName: undefined,
        enabled: true,
        environment: [],
        config: { ...defaultOmoSettings(), binaryPath: oldOmo },
      });
      const failure = yield* adapter
        .openSession({
          threadId: PARENT_ID,
          providerSessionId: ProviderSessionId.make("provider-session-omo-preset"),
          modelSelection: { instanceId: INSTANCE_ID, model: "default" },
          runtimePolicy: ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
            runtimeMode: "auto-accept-edits",
            interactionMode: "default",
            cwd: dir,
          }),
        })
        .pipe(Effect.flip);
      assert.include(failure.message, 'expected "accept-edits", got "none"');
      assert.include(failure.message, "omo update");
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live("updates an OmO that is too old for permission presets and opens the session again", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-preset-update-" });
    const updated = `${dir}/updated`;
    const oldOmo = writeFakeCli({
      directory: dir,
      name: "omo",
      source: `
import { createInterface } from "node:readline";
import * as fs from "node:fs";
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const updated = ${JSON.stringify(updated)};
if (args[0] === "update") {
  fs.writeFileSync(updated, "");
  process.exit(0);
}
for await (const line of createInterface({ input: process.stdin })) {
  const cmd = JSON.parse(line);
  const data =
    cmd.type === "get_state"
      ? {
          sessionFile: "/fake/s.jsonl",
          ...(fs.existsSync(updated) ? { effectivePermissionPreset: flag("--permission-preset") } : {}),
        }
      : {};
  process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data }) + "\\n");
}
`,
    });
    const adapter = yield* OmoAdapterV2Driver.create({
      instanceId: INSTANCE_ID,
      displayName: undefined,
      enabled: true,
      environment: [{ name: "FRIDAY_OMO_BIN", value: oldOmo, sensitive: false }],
      config: { ...defaultOmoSettings(), binaryPath: "omo" },
    });
    const runtime = yield* adapter.openSession({
      threadId: PARENT_ID,
      providerSessionId: ProviderSessionId.make("provider-session-omo-preset-update"),
      modelSelection: { instanceId: INSTANCE_ID, model: "default" },
      runtimePolicy: ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "auto-accept-edits",
        interactionMode: "default",
        cwd: dir,
      }),
    });
    assert.strictEqual(runtime.providerSession.status, "ready");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live(
  "skips redundant set_model calls across turns on the same model and uses session scope on switch",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-selection-" });
      const logPath = `${dir}/rpc.jsonl`;
      const binaryPath = writeFakeCli({
        directory: dir,
        name: "omo",
        source: `
import { createInterface } from "node:readline";
import * as fs from "node:fs";
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const logFile = ${JSON.stringify(logPath)};
let model = { provider: "google", id: "gemini-4-neon", contextWindow: 200000 };
let thinkingLevel = "medium";
for await (const line of createInterface({ input: process.stdin })) {
  const cmd = JSON.parse(line);
  fs.appendFileSync(logFile, JSON.stringify(cmd) + "\\n");
  if (cmd.type === "get_protocol_info") {
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: { capabilities: ["session_model_scope"] } }) + "\\n");
  } else if (cmd.type === "get_state") {
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: { sessionFile: "/fake/s.jsonl", effectivePermissionPreset: flag("--permission-preset"), model, thinkingLevel } }) + "\\n");
  } else if (cmd.type === "set_model") {
    model = { provider: cmd.provider, id: cmd.modelId, contextWindow: 200000 };
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: model }) + "\\n");
  } else if (cmd.type === "set_thinking_level") {
    thinkingLevel = cmd.level;
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: {} }) + "\\n");
  } else if (cmd.type === "get_entries") {
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: { leafId: "e1" } }) + "\\n");
  } else if (cmd.type === "prompt") {
    process.stdout.write(JSON.stringify({ id: cmd.id, type: "response", success: true, data: {} }) + "\\n");
    process.stdout.write(JSON.stringify({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }] }] }) + "\\n");
    process.stdout.write(JSON.stringify({ type: "agent_settled" }) + "\\n");
  }
}
`,
      });
      const adapter = yield* OmoAdapterV2Driver.create({
        instanceId: INSTANCE_ID,
        displayName: undefined,
        enabled: true,
        environment: [],
        config: { ...defaultOmoSettings(), binaryPath },
      });
      const runtimePolicy = ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: dir,
      });
      const neon = {
        instanceId: INSTANCE_ID,
        model: "google/gemini-4-neon",
        options: [{ id: "thinking", value: "medium" }],
      };
      const opus = {
        instanceId: INSTANCE_ID,
        model: "anthropic/claude-opus-5-5",
        options: [{ id: "thinking", value: "high" }],
      };
      const runtime = yield* adapter.openSession({
        threadId: PARENT_ID,
        providerSessionId: ProviderSessionId.make("provider-session-omo-selection"),
        modelSelection: neon,
        runtimePolicy,
      });
      const providerThread = yield* runtime.ensureThread({
        threadId: PARENT_ID,
        modelSelection: neon,
        runtimePolicy,
      });
      const terminals =
        yield* Queue.unbounded<
          Extract<ProviderAdapter.ProviderAdapterV2Event, { type: "turn.terminal" }>
        >();
      const fiber = yield* Stream.runForEach(runtime.events, (event) =>
        event.type === "turn.terminal" ? Queue.offer(terminals, event) : Effect.void,
      ).pipe(Effect.forkScoped);

      const now = yield* DateTime.now;
      const runTurn = (ordinal: number, modelSelection: typeof neon) => {
        const runId = RunId.make(`run:selection:${ordinal}`);
        return runtime.startTurn({
          appThread: {
            createdBy: "user",
            creationSource: "web",
            id: PARENT_ID,
            projectId: "project:fixture:omo" as OrchestrationV2AppThread["projectId"],
            title: "Selection",
            providerInstanceId: INSTANCE_ID,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            activeProviderThreadId: null,
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: PARENT_ID,
              sideChat: false,
            },
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
          threadId: PARENT_ID,
          runId,
          runOrdinal: ordinal,
          providerTurnOrdinal: ordinal,
          attemptId: RunAttemptId.make(`run-attempt:${runId}:1`),
          rootNodeId: NodeId.make(`node:${runId}:root`),
          providerThread,
          message: {
            messageId: `message:selection:${ordinal}` as never,
            text: `turn ${ordinal}`,
            attachments: [],
            createdBy: "user",
            creationSource: "web",
          },
          modelSelection,
          runtimePolicy,
        });
      };

      // Turn 1 & 2 on initial model (google/gemini-4-neon): no set_model sent.
      yield* runTurn(1, neon);
      yield* Queue.take(terminals).pipe(Effect.timeout("5 seconds"));
      yield* runTurn(2, neon);
      yield* Queue.take(terminals).pipe(Effect.timeout("5 seconds"));
      // Turn 3 switches to opus: session-scoped set_model sent once.
      yield* runTurn(3, opus);
      yield* Queue.take(terminals).pipe(Effect.timeout("5 seconds"));
      // Turn 4 stays on opus: no second set_model sent.
      yield* runTurn(4, opus);
      yield* Queue.take(terminals).pipe(Effect.timeout("5 seconds"));
      yield* Fiber.interrupt(fiber);

      const sent = (yield* fs.readFileString(logPath))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const setModelCalls = sent
        .filter((c) => c["type"] === "set_model")
        .map(({ id: _id, ...rest }) => rest);
      assert.deepEqual(setModelCalls, [
        {
          type: "set_model",
          provider: "anthropic",
          modelId: "claude-opus-5-5",
          scope: "session",
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
