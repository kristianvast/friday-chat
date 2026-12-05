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
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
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
