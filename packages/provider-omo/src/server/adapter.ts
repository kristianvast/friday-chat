import {
  ProviderThreadId,
  ProviderTurnId,
  TurnItemId,
  type ChatAttachment,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2ProviderSession,
  type ThreadId,
} from "@t3tools/contracts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import { ProviderHost } from "@t3tools/provider-core/server/ProviderHost";
import { providerMessageTextWithAttachmentPaths } from "@t3tools/provider-core/server/attachmentPrompt";
import type { ProviderAdapterDriver } from "@t3tools/provider-core/server/adapterDriver";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { CASUAL_AGENT_FOLDER, ensureAgentFolders, mirrorProjectFolder } from "../agentFolders.ts";
import {
  findInstalledOmoBinary,
  isDefaultOmoBinaryPath,
  isProvisionedOmoBinary,
  resolveOmoBinary,
  withOmoAgentDirectory,
} from "../binary.ts";
import {
  canAutoInstallOmo,
  ensureOmoBinaryInstalled,
  resolveOmoHomeDir,
  type OmoInstallProgress,
  type OmoInstallResult,
} from "../installer.ts";
import { OmoSettings } from "../settings.ts";
import { OMO_CAPABILITIES, OMO_PROVIDER } from "./capabilities.ts";
import {
  connectOmo,
  OMO_SESSION_LOCKED_EXIT_CODE,
  OmoRpcTimeoutError,
  record,
  applySelection,
  string,
  supportsSessionModelScope,
  terminalHoldsSession,
  type SelectionState,
} from "./rpc.ts";

import { now, omoTasks, ref, type TaskRows } from "./turn.ts";
import { activeTurn } from "./activeTurn.ts";
import { createOmoSubagentManager, type ParentTurnAnchor } from "./subagents.ts";
import { parseOmoCompactCommand } from "./commands.ts";
import { dialogRouter, isAsyncQuestion, isResolvedDialog } from "./dialogs.ts";
import { pendingWork, samePendingWork, wakeNotification } from "./background.ts";
import { history, invalid } from "./history.ts";
import { presets, sessionLaunch } from "./launch.ts";
import { runOmoUpdate } from "./maintenance.ts";

const WAKE_OFFER_EVENTS: ReadonlySet<unknown> = new Set([
  "message_start",
  "agent_end",
  "agent_settled",
]);
const CANCELLED_UI_METHODS: ReadonlySet<unknown> = new Set([
  "select",
  "confirm",
  "input",
  "editor",
  "question",
]);
const COMPACT_TIMEOUT_MS = 15 * 60_000;
const PRESET_NOT_APPLIED = "OmO did not apply the requested permission preset";
// A fresh OmO still loading a long session (after a restart) can take well over 15 s to take its first prompt.
const FIRST_PROMPT_TIMEOUT_MS = 60_000;
const isOmoRpcTimeout = Schema.is(OmoRpcTimeoutError);
const decodeOmoSettings = Schema.decodeSync(OmoSettings);
export const defaultOmoSettings = (): OmoSettings => ({
  ...decodeOmoSettings({}),
  binaryPath: resolveOmoBinary(),
});
export const omoBinary = (config: OmoSettings, env: NodeJS.ProcessEnv) =>
  isDefaultOmoBinaryPath(config.binaryPath)
    ? resolveOmoBinary({ env, homeDir: resolveOmoHomeDir(env) })
    : config.binaryPath;

export interface OmoInstallHooks {
  readonly onInstallProgress?: (progress: OmoInstallProgress) => void;
  readonly onInstallError?: (message: string) => void;
  readonly onInstallSuccess?: (result: OmoInstallResult) => void;
}

export const createOmoAdapter = Effect.fn("OmoAdapterV2Driver.create")(function* (
  {
    instanceId,
    environment,
    config,
    enabled,
  }: Parameters<
    ProviderAdapterDriver<
      OmoSettings,
      McpProviderSessions | FileSystem.FileSystem | Path.Path | ProviderHost
    >["create"]
  >[0],
  hooks?: OmoInstallHooks,
) {
  const env = withOmoAgentDirectory(
    yield* mergeProviderInstanceEnvironment(environment, process.env),
    config,
    resolveOmoHomeDir(process.env),
  );
  const mcp = yield* McpProviderSessions,
    fs = yield* FileSystem.FileSystem,
    path = yield* Path.Path,
    host = yield* ProviderHost,
    continuations = yield* ProviderContinuationRequests.ProviderContinuationRequests,
    runFork = Effect.runForkWith(yield* Effect.context<never>());
  const promptPayload = Effect.fnUntraced(function* (
    text: string,
    attachments: ReadonlyArray<ChatAttachment>,
  ) {
    const message = yield* providerMessageTextWithAttachmentPaths({
      text,
      attachments,
      resolveAttachmentPath: host.resolveAttachmentPath,
      resolveExtractedTextPath: host.resolveExtractedTextPath,
    });
    const images: Array<{ type: "image"; data: string; mimeType: string }> = [];
    for (const attachment of attachments) {
      const file = host.resolveAttachmentPath(attachment);
      if (file === null || !attachment.mimeType.startsWith("image/")) continue;
      const bytes = yield* fs.readFile(file);
      images.push({
        type: "image",
        data: Buffer.from(bytes).toString("base64"),
        mimeType: imageMimeTypeFromBytes(bytes) ?? attachment.mimeType,
      });
    }
    return { message, ...(images.length ? { images } : {}) };
  });
  const adapter = Adapter.ProviderAdapterV2.of({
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
        return yield* invalid("OmO is disabled or this runtime mode is unsupported");
      const launch = yield* sessionLaunch(
        { ...env, T3CODE_THREAD_ID: input.threadId },
        yield* mcp.read(input.threadId),
      ).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.mapError((cause) => invalid(`Could not prepare OmO MCP bridge: ${cause.message}`)),
      );
      let executable = omoBinary(config, env);
      if (
        isDefaultOmoBinaryPath(config.binaryPath) &&
        findInstalledOmoBinary({ env, homeDir: resolveOmoHomeDir(env) }) === undefined &&
        canAutoInstallOmo()
      ) {
        const installed = yield* Effect.tryPromise({
          try: (signal) =>
            ensureOmoBinaryInstalled({
              env,
              homeDir: resolveOmoHomeDir(env),
              ...(hooks?.onInstallProgress ? { onProgress: hooks.onInstallProgress } : {}),
              signal,
            }),
          catch: (error) => {
            const detail = error instanceof Error ? error.message : String(error);
            hooks?.onInstallError?.(detail);
            return invalid(`Could not install Friday Engine: ${detail}`);
          },
        });
        executable = installed.binaryPath;
        hooks?.onInstallSuccess?.(installed);
      }
      const sessionFile = input.initialNativeThreadId;
      if (
        sessionFile &&
        (yield* Effect.promise(() => terminalHoldsSession(executable, env, sessionFile)))
      )
        return yield* invalid(
          "This session is open in a terminal. Close it there to continue here.",
        );
      const cwd = input.runtimePolicy.cwd ?? process.cwd();
      if (config.agentFolder === CASUAL_AGENT_FOLDER) {
        yield* Effect.try({
          try: () => ensureAgentFolders(resolveOmoHomeDir(env), { env }),
          catch: () => invalid("Could not sync Casual agent settings"),
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not sync Casual agent settings", cause),
          ),
        );
      }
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
      let compactFiber: Fiber.Fiber<void, never> | undefined;
      let boundThread: OrchestrationV2ProviderThread | undefined;
      let contextWindow: number | undefined;
      let waitingWork: OrchestrationV2PendingBackgroundTask[] = [];
      let lifecycle: unknown;
      const knownTasks = new Map<
        string,
        { title: string; running: boolean; childThreadId?: ThreadId }
      >();
      const taskRows: TaskRows = new Map();
      let parentAnchor: ParentTurnAnchor | undefined;
      let subagents: ReturnType<typeof createOmoSubagentManager> | undefined;
      const dialogs = dialogRouter(
        publish,
        (id, response) => rpc.respond(id, response),
        () =>
          boundThread?.appThreadId
            ? {
                threadId: boundThread.appThreadId,
                providerThreadId: boundThread.id,
                providerSessionId: input.providerSessionId,
              }
            : undefined,
      );
      // A run OmO starts itself when a monitor or background job wakes it; held until a continuation run claims it.
      // The continuation is offered at the run's first message, so it can carry OmO's wake message as its notification.
      let wake:
        | {
            events: Record<string, unknown>[];
            offered: boolean;
            carried?: Record<string, unknown>;
          }
        | undefined;
      const publishWaitingWork = () => {
        if (!boundThread) return;
        boundThread = { ...boundThread, pendingBackgroundTasks: waitingWork, updatedAt: now() };
        publish({
          type: "provider_thread.updated",
          driver: OMO_PROVIDER,
          providerThread: boundThread,
          pendingBackgroundWork: waitingWork.length > 0,
          ...(current ? {} : { sessionScoped: true }),
        });
      };
      const deliver = (a: NonNullable<typeof current>, event: Record<string, unknown>) => {
        a.handle(event);
        if (event.type !== "agent_settled") return;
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
      };
      const offerWake = (held: NonNullable<typeof wake>, event: Record<string, unknown>) => {
        const thread = boundThread;
        const threadId = thread?.appThreadId;
        held.offered = true;
        if (!thread || !threadId) {
          wake = undefined;
          return;
        }
        const notification =
          event.type === "message_start" ? wakeNotification(record(event.message)) : undefined;
        if (notification) held.carried = event;
        const drop = () =>
          Effect.sync(() => {
            if (wake === held) wake = undefined;
          });
        runFork(
          continuations.offer({
            threadId,
            providerThreadId: thread.id,
            driver: OMO_PROVIDER,
            detail: null,
            ...(notification ? { notification } : {}),
            delivery: "adapter_buffered",
            dispatchIfCurrent: (dispatch) =>
              Effect.suspend(() =>
                wake === held && !current ? Effect.asSome(dispatch) : Effect.succeedNone,
              ),
            clearIfCurrent: drop,
            onRunEndedWithoutStarting: drop,
          }),
        );
      };
      const rpc = yield* Effect.acquireRelease(
        Effect.sync(() =>
          connectOmo({
            binary: executable,
            cwd,
            ...launch,
            preset,
            ...(input.initialNativeThreadId ? { sessionFile: input.initialNativeThreadId } : {}),
            onExit(exitInfo) {
              if (!exitInfo.expected) {
                runFork(
                  Effect.logError("OmO RPC process exited unexpectedly", {
                    threadId: boundThread?.appThreadId ?? input.threadId,
                    providerSessionId: input.providerSessionId,
                    sessionFile: input.initialNativeThreadId ?? null,
                    activeTurnId: current?.turn.id ?? null,
                    reason: exitInfo.reason,
                    exitCode: exitInfo.exitCode,
                    signal: exitInfo.signal,
                    ...(exitInfo.stderr ? { stderr: exitInfo.stderr } : {}),
                  }),
                );
              }
              if (compactFiber) {
                runFork(Fiber.interrupt(compactFiber));
                compactFiber = undefined;
              }
              current?.finish(true, false, exitInfo.expected ? undefined : exitInfo.reason);
              current = undefined;
              subagents?.dispose(exitInfo.expected ? undefined : exitInfo.reason);
              dialogs.close();
              Queue.endUnsafe(queue);
            },
            onProtocolError(detail) {
              runFork(
                Effect.logWarning("OmO RPC stdout line failed to parse as JSON", {
                  threadId: boundThread?.appThreadId ?? input.threadId,
                  providerSessionId: input.providerSessionId,
                  ...detail,
                }),
              );
            },
            onEvent(event) {
              const name = event.type === "session_info_changed" ? string(event.name) : undefined;
              if (name && boundThread?.appThreadId)
                publish({
                  type: "thread_title.updated",
                  driver: OMO_PROVIDER,
                  threadId: boundThread.appThreadId,
                  title: name,
                });
              const tasks = omoTasks(event);
              if (tasks) {
                subagents?.syncTasks(tasks, parentAnchor);
                for (const task of tasks) {
                  const childThreadId = subagents?.childThreadIdFor(task.key);
                  knownTasks.set(task.key, {
                    title: task.title,
                    running: task.status === "running",
                    ...(childThreadId ? { childThreadId } : {}),
                  });
                }
              }
              if (event.type === "session_lifecycle") lifecycle = event.lifecycle;
              if (lifecycle !== undefined && (tasks || event.type === "session_lifecycle")) {
                const next = pendingWork(lifecycle, knownTasks);
                // OmO starts its wake run a moment after the work ends; until then the thread is not done.
                const waking =
                  next.length === 0 &&
                  waitingWork.length > 0 &&
                  !current &&
                  !wake &&
                  record(lifecycle).state !== "done";
                if (!waking && !samePendingWork(next, waitingWork)) {
                  waitingWork = next;
                  publishWaitingWork();
                }
              }
              if (tasks) return;
              const a = current;
              if (!a && isAsyncQuestion(event)) {
                dialogs.handle(event);
                return;
              }
              if (!a && isResolvedDialog(event)) dialogs.handle(event);
              if (!a) {
                if (wake) {
                  wake.events.push(event);
                  if (!wake.offered && WAKE_OFFER_EVENTS.has(event.type)) offerWake(wake, event);
                } else if (event.type === "agent_start" && boundThread?.appThreadId)
                  wake = { events: [event], offered: false };
                else if (event.type === "extension_event") recent?.activity(event);
                else if (
                  event.type === "extension_ui_request" &&
                  string(event.id) &&
                  CANCELLED_UI_METHODS.has(event.method)
                )
                  rpc.respond(String(event.id), { cancelled: true });
                return;
              }
              deliver(a, event);
            },
          }),
        ),
        (r) =>
          Effect.sync(r.close).pipe(
            Effect.andThen(
              Effect.promise(() => r.exited).pipe(
                Effect.timeoutOrElse({
                  duration: "2 seconds",
                  orElse: () =>
                    Effect.sync(r.kill).pipe(Effect.andThen(Effect.promise(() => r.exited))),
                }),
              ),
            ),
          ),
      );
      subagents = createOmoSubagentManager({
        cwd,
        env,
        instanceId,
        providerSessionId: input.providerSessionId,
        publish,
        taskRows,
        requestExtension: (name, data, signal) =>
          rpc.request({ type: "extension_request", name, data }, signal),
      });
      const omoSubagents = subagents;
      const invoke = <A>(operation: (signal: AbortSignal) => Promise<A>, detail: string) =>
        Effect.tryPromise({
          try: operation,
          catch: (error) => {
            const causeMessage = error instanceof Error ? error.message : String(error);
            const stderr = rpc.stderr();
            runFork(
              Effect.logError(detail, {
                threadId: boundThread?.appThreadId ?? input.threadId,
                providerSessionId: input.providerSessionId,
                cause: causeMessage,
                ...(stderr ? { stderr } : {}),
              }),
            );
            return invalid(causeMessage ? `${detail}: ${causeMessage}` : detail);
          },
        });
      const stateTimeoutMs = isProvisionedOmoBinary(executable, resolveOmoHomeDir(env))
        ? 15_000
        : 90_000;
      const getState = invoke(
        (signal) => rpc.request({ type: "get_state" }, signal, stateTimeoutMs),
        "Could not read OmO session state",
      );
      const initialState = record(
        yield* getState.pipe(
          Effect.catch(() =>
            Effect.promise(() => rpc.exited).pipe(
              Effect.timeoutOption("500 millis"),
              Effect.flatMap(() =>
                invalid(
                  rpc.exitCode() === OMO_SESSION_LOCKED_EXIT_CODE
                    ? "This session is open in another process. Close it there to continue here."
                    : "Could not read OmO session state",
                ),
              ),
            ),
          ),
        ),
      );
      if (initialState.effectivePermissionPreset !== preset) {
        const actual = string(initialState.effectivePermissionPreset) ?? "none";
        return yield* invalid(
          `${PRESET_NOT_APPLIED} (expected "${preset}", got "${actual}"). Update OmO (\`omo update\`) or check \`permissionPreset\` in your OmO settings.`,
        );
      }
      const sessionScope = yield* Effect.promise(() => supportsSessionModelScope(rpc));
      const initialModel = record(initialState.model);
      const initialProvider = string(initialModel.provider);
      const initialModelId = string(initialModel.id);
      let prompted = false;
      let selectionState: SelectionState = {
        model:
          initialProvider && initialModelId ? `${initialProvider}/${initialModelId}` : undefined,
        thinking: string(initialState.thinkingLevel),
      };
      const nativeId = string(initialState.sessionFile);
      const nativeThreadRef = nativeId ? ref(nativeId) : null;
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
        providerInstanceId: instanceId,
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
        hasPendingBackgroundWork: Effect.sync(
          () =>
            waitingWork.length > 0 ||
            wake !== undefined ||
            dialogs.hasOpenQuestions() ||
            omoSubagents.hasActiveChildTurns(),
        ),
        backgroundTasksEndWithProcess: true,
        ensureThread: Effect.fn("OmoAdapter.ensureThread")(function* (thread) {
          if (!thread.forceNewNativeThread) {
            const childThread = omoSubagents.adoptChildThread(thread);
            if (childThread !== undefined) return childThread;
          }
          if (thread.forceNewNativeThread && input.initialNativeThreadId) {
            return yield* invalid("Start a separate OmO session for a new native thread");
          }
          if (boundThread) {
            if (boundThread.appThreadId !== thread.threadId || thread.forceNewNativeThread) {
              return yield* invalid("Start a separate OmO session for a new native thread");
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
          if (omoSubagents.isChildProviderThread(providerThread)) {
            return {
              ...providerThread,
              providerInstanceId: instanceId,
              providerSessionId: input.providerSessionId,
              status: "idle",
              updatedAt: now(),
            };
          }
          yield* historyApi.switchTo(providerThread);
          selectionState = {};
          boundThread = {
            ...providerThread,
            providerInstanceId: instanceId,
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
        compactThread: (turnInput) =>
          runtime.startTurn({
            ...turnInput,
            message: { ...turnInput.message, text: "/compact" },
          }),
        startTurn: Effect.fn("OmoAdapter.startTurn")(function* (turnInput) {
          if (omoSubagents.isChildProviderThread(turnInput.providerThread)) {
            const payload = yield* promptPayload(
              turnInput.message.text,
              turnInput.message.attachments,
            ).pipe(Effect.mapError(() => invalid("Could not read the attachments")));
            return yield* omoSubagents.startChildTurn(turnInput, payload.message, invalid);
          }
          if (current) return yield* invalid("An OmO turn is already running");
          const continuation =
            turnInput.message.createdBy === "agent" &&
            turnInput.message.creationSource === "provider";
          if (continuation && !wake) return yield* invalid("OmO has no wake to continue");
          if (turnInput.runtimePolicy.runtimeMode !== input.runtimePolicy.runtimeMode)
            return yield* invalid("Restart OmO to change its permission preset");
          // A fork is bound under the id forkThread minted, but the orchestrator starts it under its own row id.
          if (
            !boundThread ||
            boundThread.nativeThreadRef?.nativeId !==
              turnInput.providerThread.nativeThreadRef?.nativeId
          )
            return yield* invalid("OmO thread is not bound");
          boundThread = { ...boundThread, id: turnInput.providerThread.id };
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
          const anchorItems = new Map<
            string,
            { ordinal: number; startedAt: ReturnType<typeof now> }
          >();
          parentAnchor = {
            appThread: turnInput.appThread,
            threadId: turnInput.threadId,
            runId: turnInput.runId,
            rootNodeId: turnInput.rootNodeId,
            providerThreadId: turnInput.providerThread.id,
            providerTurnId: turn.id,
            base: (id) => {
              const stamp = now();
              const saved = anchorItems.get(id) ?? {
                ordinal: 10_000 + anchorItems.size + 1,
                startedAt: stamp,
              };
              anchorItems.set(id, saved);
              return {
                ...saved,
                id: TurnItemId.make(`${turn.id}:${id}`),
                threadId: turnInput.threadId,
                runId: turnInput.runId,
                nodeId: turnInput.rootNodeId,
                providerThreadId: turnInput.providerThread.id,
                providerTurnId: turn.id,
                nativeItemRef: ref(id),
                parentItemId: null,
                updatedAt: stamp,
                completedAt: null,
              };
            },
          };
          omoSubagents.setParentAnchor(parentAnchor);
          const active = activeTurn(turnInput, turn, publish, dialogs, taskRows);
          const compactCommand =
            continuation || turnInput.message.attachments.length > 0
              ? null
              : parseOmoCompactCommand(turnInput.message.text);
          const payload =
            continuation || compactCommand !== null
              ? undefined
              : yield* promptPayload(turnInput.message.text, turnInput.message.attachments).pipe(
                  Effect.mapError(() => invalid("Could not read the attachments")),
                );
          const held = wake;
          if (held) {
            if (compactCommand !== null) {
              return yield* invalid("Wait for the active OmO turn to finish before compacting.");
            }
            publish({
              type: "provider_turn.updated",
              driver: OMO_PROVIDER,
              threadId: turnInput.threadId,
              providerTurn: turn,
            });
            wake = undefined;
            current = active;
            // A continuation message already shows the wake that started this run.
            for (const event of held.events)
              if (!continuation || event !== held.carried) deliver(active, event);
            if (!payload) return;
            // OmO is still running its wake, so the user's message waits behind it.
            yield* invoke(
              (signal) =>
                rpc.request({ type: "prompt", ...payload, streamingBehavior: "followUp" }, signal),
              "OmO did not accept the prompt",
            );
            return;
          }
          current = active;
          selectionState = yield* invoke(
            (signal) =>
              applySelection(rpc, turnInput.modelSelection, signal, {
                sessionScope,
                current: selectionState,
              }),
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
            const actual = string(state.effectivePermissionPreset) ?? "none";
            return yield* invalid(
              `OmO permission preset changed (expected "${preset}", got "${actual}").`,
            );
          }
          const rawContextWindow = record(state.model).contextWindow;
          contextWindow = typeof rawContextWindow === "number" ? rawContextWindow : undefined;
          active.state(state, compactCommand === null);
          publish({
            type: "provider_turn.updated",
            driver: OMO_PROVIDER,
            threadId: turnInput.threadId,
            providerTurn: turn,
          });
          if (compactCommand !== null) {
            const command =
              compactCommand.customInstructions === undefined
                ? { type: "compact" }
                : { type: "compact", customInstructions: compactCommand.customInstructions };
            const fiber = runFork(
              Effect.tryPromise({
                try: (signal) => rpc.request(command, signal, COMPACT_TIMEOUT_MS),
                catch: (error) =>
                  invalid(
                    error instanceof Error && error.message.length > 0
                      ? error.message
                      : "OmO context compaction failed.",
                  ),
              }).pipe(
                Effect.flatMap((data) =>
                  Effect.gen(function* () {
                    if (current !== active) return;
                    active.completeCompaction(data);
                    const entries = yield* Effect.tryPromise({
                      try: (signal) => rpc.request({ type: "get_entries", tail: 1 }, signal),
                      catch: () => invalid("Could not read OmO entries"),
                    }).pipe(Effect.orElseSucceed(() => undefined));
                    const leaf = string(record(entries).leafId);
                    if (current === active && leaf) active.checkpoint(leaf);
                    if (current === active) {
                      active.finish();
                      recent = active;
                      current = undefined;
                    }
                  }),
                ),
                Effect.catch((error) =>
                  Effect.sync(() => {
                    if (current !== active) return;
                    const aborted = active.wasAborted();
                    const message = error.detail || "OmO context compaction failed.";
                    active.failCompaction(message, aborted);
                    if (aborted) active.finish(false, false);
                    else active.finish(false, true, message);
                    recent = active;
                    current = undefined;
                  }),
                ),
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    if (current !== active) return;
                    active.failCompaction("OmO context compaction stopped.", true);
                    active.finish(false, false);
                    recent = active;
                    current = undefined;
                  }),
                ),
                Effect.ensuring(
                  Effect.sync(() => {
                    if (compactFiber === fiber) compactFiber = undefined;
                  }),
                ),
              ),
            );
            compactFiber = fiber;
            return;
          }
          yield* invoke(
            (signal) =>
              rpc
                .request(
                  { type: "prompt", ...payload },
                  signal,
                  prompted ? undefined : FIRST_PROMPT_TIMEOUT_MS,
                )
                .catch((error: unknown) => {
                  // OmO may still start the prompt late; stop it so a retry is the only turn.
                  if (isOmoRpcTimeout(error))
                    runFork(
                      invoke(
                        (s) => rpc.request({ type: "abort" }, s),
                        "Could not stop the late OmO prompt",
                      ).pipe(Effect.orElseSucceed(() => undefined)),
                    );
                  throw error;
                }),
            "OmO did not accept the prompt",
          ).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                prompted = true;
              }),
            ),
            Effect.onError((cause) =>
              Effect.sync(() => {
                if (current === active) {
                  const squashed = Cause.squash(cause);
                  const message =
                    squashed instanceof Error && squashed.message ? squashed.message : undefined;
                  active.finish(false, true, message);
                  current = undefined;
                }
              }),
            ),
          );
        }),
        steerTurn: Effect.fnUntraced(function* (i) {
          if (omoSubagents.isChildProviderThread(i.providerThread)) {
            const payload = yield* promptPayload(i.message.text, i.message.attachments).pipe(
              Effect.mapError(() => invalid("Could not read the attachments")),
            );
            return yield* omoSubagents.steerChildTurn(i, payload.message, invalid);
          }
          if (!current || current.turn.id !== i.providerTurnId) {
            return yield* invalid("Cannot steer this OmO turn");
          }
          const payload = yield* promptPayload(i.message.text, i.message.attachments).pipe(
            Effect.mapError(() => invalid("Could not read the attachments")),
          );
          yield* invoke(
            (s) =>
              rpc.request({ type: "steer", ...payload, clientMessageId: i.message.messageId }, s),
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
        interruptTurn: Effect.fn("OmoAdapter.interruptTurn")(function* ({
          providerThread,
          providerTurnId,
        }) {
          const childTaskId = omoSubagents.resolveTaskIdFromProviderThread(providerThread);
          if (childTaskId !== undefined) {
            yield* omoSubagents.cancelTask(childTaskId, invalid);
            return;
          }
          if (!current || current.turn.id !== providerTurnId) return;
          current.interrupt();
          if (compactFiber) {
            runFork(Fiber.interrupt(compactFiber));
            compactFiber = undefined;
          }
          yield* invoke(
            (s) => rpc.request({ type: "clear_queue" }, s),
            "Could not clear OmO queue",
          ).pipe(Effect.orElseSucceed(() => undefined));
          yield* invoke(
            (signal) => rpc.request({ type: "abort" }, signal),
            "Could not interrupt the OmO turn",
          );
        }),
        stopSubagent: Effect.fn("OmoAdapter.stopSubagent")(function* ({ nativeTaskId }) {
          return yield* omoSubagents.cancelTask(nativeTaskId, invalid);
        }),
        respondToRuntimeRequest: (r) =>
          Effect.try({
            try: () => dialogs.answer(r),
            catch: () => invalid("Unknown or expired OmO request"),
          }),
        ...historyApi.api,
        readThreadSnapshot: Effect.fnUntraced(function* (snapshotInput) {
          if (omoSubagents.isChildProviderThread(snapshotInput.providerThread)) {
            return {
              providerThread: snapshotInput.providerThread,
              messages: [],
              runtimeRequests: [],
            };
          }
          return yield* historyApi.api.readThreadSnapshot(snapshotInput);
        }),
      };
      return runtime;
    }),
  });
  const open = Effect.fnUntraced(function* (input: Parameters<typeof adapter.openSession>[0]) {
    const parent = yield* Scope.Scope;
    const attempt = yield* Scope.make();
    yield* Scope.addFinalizer(parent, Scope.close(attempt, Exit.void));
    return yield* adapter.openSession(input).pipe(
      Effect.provideService(Scope.Scope, attempt),
      Effect.onExit((exit) =>
        Exit.isFailure(exit) ? Scope.close(attempt, Exit.void) : Effect.void,
      ),
    );
  });
  // An OmO that was already on the computer can be too old for permission presets: update it once and open again.
  const updateEngine = Effect.tryPromise({
    try: (signal) => runOmoUpdate({ env, homeDir: resolveOmoHomeDir(env), signal }),
    catch: (error) =>
      invalid(
        `Friday Engine (OmO) on this computer is too old and could not be updated automatically: ${error instanceof Error ? error.message : String(error)}. Run \`omo update\` in a terminal, then try again.`,
      ),
  });
  return Adapter.ProviderAdapterV2.of({
    ...adapter,
    openSession: Effect.fn("OmoAdapter.openSessionOnCurrentEngine")((input) =>
      open(input).pipe(
        Effect.catchIf(
          (error) =>
            error._tag === "ProviderAdapterProtocolError" &&
            error.detail.startsWith(PRESET_NOT_APPLIED) &&
            isDefaultOmoBinaryPath(config.binaryPath),
          () => updateEngine.pipe(Effect.andThen(open(input))),
        ),
      ),
    ),
  });
});

export const OmoAdapterV2Driver: ProviderAdapterDriver<
  OmoSettings,
  McpProviderSessions | FileSystem.FileSystem | Path.Path | ProviderHost
> = {
  driverKind: OMO_PROVIDER,
  configSchema: OmoSettings,
  defaultConfig: defaultOmoSettings,
  create: (input) => createOmoAdapter(input),
};
