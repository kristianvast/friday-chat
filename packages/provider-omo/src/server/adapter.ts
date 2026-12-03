import {
  ProviderThreadId,
  ProviderTurnId,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2ProviderSession,
} from "@t3tools/contracts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import type { ProviderAdapterDriver } from "@t3tools/provider-core/server/adapterDriver";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { mirrorProjectFolder } from "../agentFolders.ts";
import { resolveOmoBinary, withOmoAgentDirectory } from "../binary.ts";
import { OmoSettings } from "../settings.ts";
import { OMO_CAPABILITIES, OMO_PROVIDER } from "./capabilities.ts";
import { connectOmo, record, applySelection, string, terminalHoldsSession } from "./rpc.ts";

import { now } from "./turn.ts";
import { activeTurn } from "./activeTurn.ts";
import { history, invalid } from "./history.ts";
import { presets, sessionLaunch } from "./launch.ts";
const decodeOmoSettings = Schema.decodeSync(OmoSettings);
export const defaultOmoSettings = (): OmoSettings => ({
  ...decodeOmoSettings({}),
  binaryPath: resolveOmoBinary(),
});
export const omoBinary = (config: OmoSettings, env: NodeJS.ProcessEnv) =>
  config.binaryPath === "omo" ? resolveOmoBinary({ env }) : config.binaryPath;

const unsupported = (detail: string) =>
  Effect.fail(
    new Adapter.ProviderAdapterProtocolError({
      driver: OMO_PROVIDER,
      detail,
    }),
  );

export const OmoAdapterV2Driver: ProviderAdapterDriver<
  OmoSettings,
  McpProviderSessions | FileSystem.FileSystem | Path.Path
> = {
  driverKind: OMO_PROVIDER,
  configSchema: OmoSettings,
  defaultConfig: defaultOmoSettings,
  create: Effect.fn("OmoAdapterV2Driver.create")(function* ({
    instanceId,
    environment,
    config,
    enabled,
  }) {
    const env = withOmoAgentDirectory(
      yield* mergeProviderInstanceEnvironment(environment, process.env),
      config,
    );
    const mcp = yield* McpProviderSessions,
      fs = yield* FileSystem.FileSystem,
      path = yield* Path.Path;
    return Adapter.ProviderAdapterV2.of({
      driver: OMO_PROVIDER,
      instanceId,
      getCapabilities: Effect.fn("OmoAdapter.getCapabilities")(() =>
        Effect.succeed(OMO_CAPABILITIES),
      ),
      planSelectionTransition: Effect.fn("OmoAdapter.planSelectionTransition")(() =>
        Effect.succeed(turnScopedSelectionTransition()),
      ),
      openSession: Effect.fn("OmoAdapter.openSession")(function* (input) {
        const preset = presets[input.runtimePolicy.runtimeMode];
        if (!enabled || !preset)
          return yield* unsupported("OmO is disabled or this runtime mode is unsupported");
        const launch = yield* sessionLaunch(
          { ...env, T3CODE_THREAD_ID: input.threadId },
          yield* mcp.read(input.threadId),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.mapError((cause) => invalid(`Could not prepare OmO MCP bridge: ${cause.message}`)),
        );
        const sessionFile = input.initialNativeThreadId;
        if (
          sessionFile &&
          (yield* Effect.promise(() =>
            terminalHoldsSession(omoBinary(config, env), env, sessionFile),
          ))
        )
          return yield* unsupported(
            "This session is open in a terminal. Close it there to continue here.",
          );
        const cwd = input.runtimePolicy.cwd ?? process.cwd();
        yield* Effect.try({
          try: () => mirrorProjectFolder(cwd),
          catch: () => invalid("Could not link .friday and .omo"),
        }).pipe(
          Effect.catchCause((cause) => Effect.logWarning("Could not link .friday and .omo", cause)),
        );
        const queue = yield* Queue.unbounded<Adapter.ProviderAdapterV2Event, Cause.Done>();
        const publish = (event: Adapter.ProviderAdapterV2Event) => Queue.offerUnsafe(queue, event);
        const stamp = now();
        const providerSession: OrchestrationV2ProviderSession = {
          id: input.providerSessionId,
          driver: OMO_PROVIDER,
          providerInstanceId: instanceId,
          status: "ready",
          cwd,
          model: input.modelSelection.model,
          capabilities: OMO_CAPABILITIES,
          extensionStatuses: [],
          createdAt: stamp,
          updatedAt: stamp,
          lastError: null,
        };
        let current: ReturnType<typeof activeTurn> | undefined, recent: typeof current;
        let boundThread: OrchestrationV2ProviderThread | undefined;
        let contextWindow: number | undefined;
        const rpc = yield* Effect.acquireRelease(
          Effect.sync(() =>
            connectOmo({
              binary: omoBinary(config, env),
              cwd,
              ...launch,
              preset,
              ...(input.initialNativeThreadId ? { sessionFile: input.initialNativeThreadId } : {}),
              onExit() {
                current?.finish(true);
                current = undefined;
                Queue.endUnsafe(queue);
              },
              onEvent(event) {
                const a = current;
                if (!a) {
                  if (event.type === "extension_event") recent?.activity(event);
                  else if (
                    event.type === "extension_ui_request" &&
                    string(event.id) &&
                    ["select", "confirm", "input", "editor", "question"].includes(
                      String(event.method),
                    )
                  )
                    rpc.respond(String(event.id), { cancelled: true });
                  return;
                }
                a.handle(event);
                if (event.type === "agent_settled") {
                  void rpc
                    .request({ type: "get_entries", tail: 1 })
                    .then((data) => {
                      const leaf = string(record(data).leafId);
                      if (current === a && leaf) a.checkpoint(leaf);
                    })
                    .catch(() => undefined)
                    .finally(() => {
                      if (current === a) {
                        a.finish();
                        recent = a;
                        current = undefined;
                      }
                    });
                }
              },
            }),
          ),
          (r) => Effect.sync(r.close),
        );
        const invoke = <A>(operation: (signal: AbortSignal) => Promise<A>, detail: string) =>
          Effect.tryPromise({
            try: operation,
            catch: () => new Adapter.ProviderAdapterProtocolError({ driver: OMO_PROVIDER, detail }),
          });
        const getState = invoke(
          (signal) => rpc.request({ type: "get_state" }, signal),
          "Could not read OmO session state",
        );
        const initialState = record(yield* getState);
        if (initialState.effectivePermissionPreset !== preset)
          return yield* invalid("OmO did not apply the requested permission preset");
        const nativeId = string(initialState.sessionFile);
        const nativeThreadRef = nativeId
          ? { driver: OMO_PROVIDER, nativeId, strength: "strong" as const }
          : null;
        const makeThread = (
          thread: Adapter.ProviderAdapterV2EnsureThreadInput,
          id: ProviderThreadId,
        ): OrchestrationV2ProviderThread => ({
          id,
          driver: OMO_PROVIDER,
          providerInstanceId: instanceId,
          providerSessionId: input.providerSessionId,
          appThreadId: thread.threadId,
          ownerNodeId: null,
          nativeThreadRef,
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          forkedFrom: null,
          pendingBackgroundTasks: [],
          contextUsage: null,
          nativeMetadata: null,
          goal: null,
          createdAt: now(),
          updatedAt: now(),
        });
        const ready = (thread: OrchestrationV2ProviderThread): OrchestrationV2ProviderThread => ({
          ...thread,
          nativeThreadRef,
          providerSessionId: input.providerSessionId,
          status: "idle",
          updatedAt: now(),
        });
        const historyApi = history(
          (cmd) => invoke((s) => rpc.request(cmd, s), "OmO history command failed"),
          () => !!current,
          (t) => {
            boundThread = t;
          },
        );
        const runtime: Adapter.ProviderAdapterV2SessionRuntime = {
          driver: OMO_PROVIDER,
          instanceId,
          providerSessionId: input.providerSessionId,
          providerSession,
          canResumeAfterRestart: Boolean(nativeId),
          events: Stream.fromQueue(queue),
          ensureThread: Effect.fn("OmoAdapter.ensureThread")(function* (thread) {
            if (thread.forceNewNativeThread && input.initialNativeThreadId) {
              return yield* unsupported("Start a separate OmO session for a new native thread");
            }
            if (boundThread) {
              if (boundThread.appThreadId !== thread.threadId || thread.forceNewNativeThread) {
                return yield* unsupported("Start a separate OmO session for a new native thread");
              }
              return boundThread;
            }
            const stored = thread.forceNewNativeThread ? undefined : thread.existingProviderThread;
            // The orchestrator starts turns on the row it stored, so a row without a native thread yet is adopted, not replaced.
            if (
              stored &&
              (stored.nativeThreadRef === null || stored.nativeThreadRef.nativeId === nativeId)
            ) {
              boundThread = ready(stored);
            } else {
              boundThread = makeThread(thread, ProviderThreadId.make(yield* randomUuidV4));
            }
            return boundThread;
          }),
          resumeThread: Effect.fnUntraced(function* ({ providerThread }) {
            yield* historyApi.switchTo(providerThread);
            boundThread = {
              ...providerThread,
              providerSessionId: input.providerSessionId,
              status: "idle",
              updatedAt: now(),
            };
            return boundThread;
          }),
          getModelContextWindow: (selection) =>
            selection.model === (current?.input.modelSelection.model ?? input.modelSelection.model)
              ? contextWindow
              : undefined,
          startTurn: Effect.fn("OmoAdapter.startTurn")(function* (turnInput) {
            if (current) return yield* unsupported("An OmO turn is already running");
            if (turnInput.message.attachments.length > 0)
              return yield* unsupported("OmO attachments are not supported");
            if (turnInput.runtimePolicy.runtimeMode !== input.runtimePolicy.runtimeMode)
              return yield* unsupported("Restart OmO to change its permission preset");
            if (boundThread?.id !== turnInput.providerThread.id)
              return yield* invalid("OmO thread is not bound");
            const turn: OrchestrationV2ProviderTurn = {
              id: ProviderTurnId.make(yield* randomUuidV4),
              providerThreadId: turnInput.providerThread.id,
              nodeId: turnInput.rootNodeId,
              runAttemptId: turnInput.attemptId,
              nativeTurnRef: null,
              ordinal: turnInput.providerTurnOrdinal,
              status: "running",
              startedAt: now(),
              completedAt: null,
            };
            const active = activeTurn(turnInput, turn, publish, rpc.respond);
            current = active;
            yield* invoke(
              (signal) => applySelection(rpc, turnInput.modelSelection, signal),
              "Could not select the OmO model",
            ).pipe(
              Effect.onError(() =>
                Effect.sync(() => {
                  if (current === active) current = undefined;
                }),
              ),
            );
            const state = record(
              yield* getState.pipe(
                Effect.onError(() =>
                  Effect.sync(() => {
                    current = undefined;
                  }),
                ),
              ),
            );
            if (state.effectivePermissionPreset !== preset) {
              current = undefined;
              return yield* invalid("OmO permission preset changed");
            }
            contextWindow =
              typeof record(state.model).contextWindow === "number"
                ? Number(record(state.model).contextWindow)
                : undefined;
            active.state(state);
            publish({
              type: "provider_turn.updated",
              driver: OMO_PROVIDER,
              threadId: turnInput.threadId,
              providerTurn: turn,
            });
            yield* invoke(
              (signal) => rpc.request({ type: "prompt", message: turnInput.message.text }, signal),
              "OmO did not accept the prompt",
            ).pipe(
              Effect.onError(() =>
                Effect.sync(() => {
                  if (current === active) {
                    active.finish(false, true);
                    current = undefined;
                  }
                }),
              ),
            );
          }),
          steerTurn: Effect.fnUntraced(function* (i) {
            if (!current || current.turn.id !== i.providerTurnId || i.message.attachments.length) {
              return yield* invalid("Cannot steer this OmO turn");
            }
            yield* invoke(
              (s) =>
                rpc.request(
                  { type: "steer", message: i.message.text, clientMessageId: i.message.messageId },
                  s,
                ),
              "OmO did not accept the steer",
            );
            publish({
              type: "steer.updated",
              driver: OMO_PROVIDER,
              threadId: i.threadId,
              runId: i.runId,
              messageId: i.message.messageId,
              status: "pending",
            });
          }),
          interruptTurn: Effect.fn("OmoAdapter.interruptTurn")(function* ({ providerTurnId }) {
            if (!current || current.turn.id !== providerTurnId) return;
            current.interrupt();
            yield* invoke(
              (s) => rpc.request({ type: "clear_queue" }, s),
              "Could not clear OmO queue",
            ).pipe(Effect.orElseSucceed(() => undefined));
            yield* invoke(
              (signal) => rpc.request({ type: "abort" }, signal),
              "Could not interrupt the OmO turn",
            );
          }),
          respondToRuntimeRequest: (r) =>
            Effect.try({
              try: () => {
                if (!current) throw new Error();
                current.dialogs.answer(r);
              },
              catch: () => invalid("Unknown or expired OmO request"),
            }),
          ...historyApi.api,
        };
        return runtime;
      }),
    });
  }),
};
