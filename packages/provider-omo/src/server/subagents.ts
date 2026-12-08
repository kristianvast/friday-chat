// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  MessageId,
  NodeId,
  ProviderTurnId,
  TurnItemId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2TurnItem,
  type ProviderInstanceId,
  type ProviderSessionId,
  type ProviderThreadId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import type * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import {
  makeSubagentChildThread,
  makeSubagentConversationArtifacts,
  subagentThreadTitle,
} from "@t3tools/provider-core/server/subagentProjection";
import { toolOutputImages } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { OMO_PROVIDER as driver } from "./capabilities.ts";
import { record, string } from "./rpc.ts";
import {
  contentText,
  now,
  ref,
  type OmoTaskSnapshot,
  type Publish,
  type TaskRows,
} from "./turn.ts";

const OMO_AGENT_DIR_ENV_KEYS = [
  "OMO_CODING_AGENT_DIR",
  "SENPI_CODING_AGENT_DIR",
  "PI_CODING_AGENT_DIR",
] as const;

const ACCEPTED_SEND_KINDS: ReadonlySet<string> = new Set([
  "steered",
  "revived",
  "queued",
  "held",
  "capacity_deferred",
  "continued",
]);

const POLL_INTERVAL_MS = 350;

function canonicalPath(dir: string): string {
  const resolved = NodePath.resolve(dir);
  try {
    return NodeFS.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function hasAnyFiles(dir: string): boolean {
  try {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.includes(".")) return true;
      if (hasAnyFiles(NodePath.join(dir, entry.name))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function projectStateSlug(cwd: string): string {
  const real = canonicalPath(cwd);
  const hash = NodeCrypto.createHash("sha256").update(real).digest("hex").slice(0, 12);
  const base = NodePath.basename(real).replace(/[^\p{L}\p{N}._-]/gu, "_") || "root";
  return `${base}-${hash}`;
}

function resolveAgentDir(env: NodeJS.ProcessEnv): string {
  for (const key of OMO_AGENT_DIR_ENV_KEYS) {
    const value = env[key]?.trim();
    if (value) return NodePath.resolve(value);
  }
  const home = env["HOME"] ?? env["USERPROFILE"] ?? NodeOS.homedir();
  return NodePath.join(home, ".omo", "agent");
}

function closeFdSafely(fd: number) {
  try {
    NodeFS.closeSync(fd);
  } catch {
    return;
  }
}

export function resolveOmoTaskStateDir(cwd: string, env: NodeJS.ProcessEnv): string {
  const inProject = NodePath.join(NodePath.resolve(cwd), ".omo", "senpi-task");
  if (NodeFS.existsSync(inProject) && hasAnyFiles(inProject)) {
    return inProject;
  }
  return NodePath.join(resolveAgentDir(env), "projects", projectStateSlug(cwd), "senpi-task");
}

export function childSessionDirectory(stateDir: string, taskId: string): string {
  return NodePath.join(stateDir, "children", taskId, "sessions", taskId);
}

export function findChildSessionFile(stateDir: string, taskId: string): string | null {
  const dir = childSessionDirectory(stateDir, taskId);
  try {
    let latest: { path: string; mtimeMs: number } | undefined;
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const fullPath = NodePath.join(dir, entry.name);
      const mtimeMs = NodeFS.statSync(fullPath).mtimeMs;
      if (
        latest === undefined ||
        mtimeMs > latest.mtimeMs ||
        (mtimeMs === latest.mtimeMs && fullPath > latest.path)
      ) {
        latest = { path: fullPath, mtimeMs };
      }
    }
    return latest?.path ?? null;
  } catch {
    return null;
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : undefined);

function parseTimestamp(value: unknown, fallback: DateTime.Utc): DateTime.Utc {
  if (typeof value !== "string") return fallback;
  const parsed = DateTime.make(value);
  return parsed._tag === "Some" ? parsed.value : fallback;
}

function modelFromEntry(entry: Record<string, unknown>): string | null {
  const chosen = record(entry.effective_model ?? entry.resolved_model);
  const provider = string(chosen.provider);
  const modelId = string(chosen.model_id);
  return provider && modelId ? `${provider}/${modelId}` : (string(entry.model) ?? null);
}

function resultFromEntry(entry: Record<string, unknown>): string | null {
  return (
    string(entry.final_response) ?? string(entry.result) ?? string(entry.error_message) ?? null
  );
}

interface ActiveChildTurn {
  readonly input: Adapter.ProviderAdapterV2TurnInput;
  readonly turn: OrchestrationV2ProviderTurn;
  readonly baselineUpdatedAt: string | undefined;
  sawRunningAfterSend: boolean;
  lastAssistantItem: Extract<OrchestrationV2TurnItem, { type: "assistant_message" }> | undefined;
  emittedAssistantInTurn: boolean;
  interrupted: boolean;
}

interface ChildTaskState {
  readonly taskId: string;
  readonly ordinal: number;
  readonly childThreadId: ThreadId;
  readonly childProviderThreadId: ProviderThreadId;
  readonly childRootNodeId: NodeId;
  readonly nativeTurnId: ProviderTurnId;
  readonly subagentId: NodeId;
  appThread: OrchestrationV2AppThread | undefined;
  providerThread: OrchestrationV2ProviderThread;
  parentRow: Extract<OrchestrationV2TurnItem, { type: "subagent" }> | undefined;
  parentNodeId: NodeId | undefined;
  status: "running" | "completed" | "failed" | "cancelled";
  lastUpdatedAtRaw: string | undefined;
  title: string;
  model: string | null;
  agent: string | undefined;
  prompt: string;
  progress: string;
  toolCalls: number | undefined;
  result: string | null;
  startedAt: DateTime.Utc;
  completedAt: DateTime.Utc | null;
  emittedThread: boolean;
  emittedNativeTurn: boolean;
  seededPrompt: string | undefined;
  activeTurn: ActiveChildTurn | undefined;
  readonly skipNextUserTexts: string[];
  sessionFilePath: string | null;
  byteOffset: number;
  remainder: string;
  itemOrdinal: number;
  readonly seenEntryIds: Set<string>;
  readonly toolItems: Map<string, OrchestrationV2TurnItem>;
  watcher: NodeFS.FSWatcher | undefined;
  pollTimer: ReturnType<typeof setInterval> | undefined;
}

export interface ParentTurnAnchor {
  readonly appThread: OrchestrationV2AppThread;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly rootNodeId: NodeId;
  readonly providerThreadId: ProviderThreadId;
  readonly providerTurnId: ProviderTurnId;
  readonly base: (id: string) => {
    readonly id: TurnItemId;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly nodeId: NodeId;
    readonly providerThreadId: ProviderThreadId;
    readonly providerTurnId: ProviderTurnId;
    readonly nativeItemRef: ReturnType<typeof ref>;
    readonly parentItemId: null;
    readonly ordinal: number;
    readonly startedAt: DateTime.Utc;
    readonly updatedAt: DateTime.Utc;
    readonly completedAt: null;
  };
}

export interface OmoSubagentManagerOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly instanceId: ProviderInstanceId;
  readonly providerSessionId: ProviderSessionId;
  readonly publish: Publish;
  readonly taskRows: TaskRows;
  readonly requestExtension: (
    name: string,
    data: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<unknown>;
}

export function createOmoSubagentManager(options: OmoSubagentManagerOptions) {
  const stateDir = resolveOmoTaskStateDir(options.cwd, options.env);
  const byTaskId = new Map<string, ChildTaskState>();
  const byChildThreadId = new Map<ThreadId, ChildTaskState>();
  const byProviderThreadId = new Map<ProviderThreadId, ChildTaskState>();
  let parentAppThread: OrchestrationV2AppThread | undefined;
  let lastParentAnchor: ParentTurnAnchor | undefined;
  let nextOrdinal = 0;
  let disposed = false;

  const setParentAppThread = (thread: OrchestrationV2AppThread) => {
    parentAppThread = thread;
  };

  const setParentAnchor = (anchor: ParentTurnAnchor) => {
    parentAppThread = anchor.appThread;
    lastParentAnchor = anchor;
  };

  const resolveTaskIdFromProviderThread = (
    providerThread: Pick<OrchestrationV2ProviderThread, "id" | "appThreadId" | "nativeThreadRef">,
  ): string | undefined => {
    const known =
      byProviderThreadId.get(providerThread.id) ??
      (providerThread.appThreadId !== null
        ? byChildThreadId.get(providerThread.appThreadId)
        : undefined);
    if (known !== undefined) return known.taskId;
    const nativeId = providerThread.nativeThreadRef?.nativeId;
    if (nativeId != null && nativeId.startsWith("st_")) return nativeId;
    return undefined;
  };

  const isChildProviderThread = (
    providerThread: Pick<OrchestrationV2ProviderThread, "id" | "appThreadId" | "nativeThreadRef">,
  ): boolean => resolveTaskIdFromProviderThread(providerThread) !== undefined;

  const isChildThreadId = (threadId: ThreadId): boolean => byChildThreadId.has(threadId);

  const closeWatcherSafely = (watcher: NodeFS.FSWatcher | undefined) => {
    if (watcher === undefined) return;
    try {
      watcher.close();
    } catch {
      return;
    }
  };

  const stopWatching = (child: ChildTaskState) => {
    closeWatcherSafely(child.watcher);
    child.watcher = undefined;
    if (child.pollTimer !== undefined) {
      clearInterval(child.pollTimer);
      child.pollTimer = undefined;
    }
  };

  const emitParentSubagentRow = (child: ChildTaskState, stamp: DateTime.Utc) => {
    const row = child.parentRow;
    if (row === undefined) return;
    const completedAt = child.status === "running" ? null : (child.completedAt ?? stamp);
    options.publish({
      type: "subagent.updated",
      driver,
      subagent: {
        id: child.subagentId,
        threadId: row.threadId,
        runId: row.runId,
        parentNodeId: child.parentNodeId ?? row.nodeId ?? child.childRootNodeId,
        origin: "provider_native",
        createdBy: "agent",
        driver,
        providerInstanceId: options.instanceId,
        providerThreadId: row.providerThreadId,
        childThreadId: child.childThreadId,
        nativeTaskRef: ref(child.taskId),
        prompt: child.prompt,
        title: child.title,
        ...(child.agent ? { agent: child.agent } : {}),
        model: child.model,
        status: child.status,
        progress: child.progress,
        ...(child.toolCalls === undefined ? {} : { toolCalls: child.toolCalls }),
        result: child.result,
        startedAt: child.startedAt,
        completedAt,
        updatedAt: stamp,
      },
    });
    const turnItem: Extract<OrchestrationV2TurnItem, { type: "subagent" }> = {
      ...row,
      status: child.status,
      title: child.title,
      completedAt,
      updatedAt: stamp,
      subagentId: child.subagentId,
      origin: "provider_native",
      driver,
      providerInstanceId: options.instanceId,
      childThreadId: child.childThreadId,
      prompt: child.prompt,
      result: child.result,
      progress: child.progress,
    };
    child.parentRow = turnItem;
    options.taskRows.set(child.taskId, turnItem);
    options.publish({ type: "turn_item.updated", driver, turnItem });
  };

  const emitChildNativeStatus = (child: ChildTaskState, stamp: DateTime.Utc) => {
    const active = child.status === "running";
    const completedAt = active ? null : (child.completedAt ?? stamp);
    const providerThread: OrchestrationV2ProviderThread = {
      ...child.providerThread,
      status: active ? "active" : "idle",
      updatedAt: stamp,
    };
    child.providerThread = providerThread;
    options.publish({ type: "provider_thread.updated", driver, providerThread });
    if (child.activeTurn !== undefined) return;
    child.emittedNativeTurn = true;
    options.publish({
      type: "provider_turn.updated",
      driver,
      threadId: child.childThreadId,
      providerTurn: {
        id: child.nativeTurnId,
        providerThreadId: child.childProviderThreadId,
        nodeId: child.childRootNodeId,
        runAttemptId: null,
        nativeTurnRef: ref(`${child.taskId}:native`),
        ordinal: 1,
        status: child.status,
        startedAt: child.startedAt,
        completedAt,
      },
    });
    options.publish({
      type: "node.updated",
      driver,
      node: {
        id: child.childRootNodeId,
        threadId: child.childThreadId,
        runId: null,
        parentNodeId: null,
        rootNodeId: child.childRootNodeId,
        kind: "root_turn",
        status: child.status,
        countsForRun: false,
        providerThreadId: child.childProviderThreadId,
        providerTurnId: child.nativeTurnId,
        nativeItemRef: ref(child.taskId),
        runtimeRequestId: null,
        checkpointScopeId: null,
        startedAt: child.startedAt,
        completedAt,
      },
    });
  };

  const emitChildTurnItem = (child: ChildTaskState, turnItem: OrchestrationV2TurnItem) => {
    options.publish({ type: "turn_item.updated", driver, turnItem });
  };

  const currentItemContext = (child: ChildTaskState) => {
    if (child.activeTurn !== undefined) {
      return {
        runId: child.activeTurn.input.runId,
        nodeId: child.activeTurn.input.rootNodeId,
        providerTurnId: child.activeTurn.turn.id,
      };
    }
    return {
      runId: null,
      nodeId: child.childRootNodeId,
      providerTurnId: child.nativeTurnId,
    };
  };

  const consumeSkipUserText = (child: ChildTaskState, text: string): boolean => {
    const normalized = text.trim();
    if (!normalized) return true;
    const index = child.skipNextUserTexts.indexOf(normalized);
    if (index >= 0) {
      child.skipNextUserTexts.splice(index, 1);
      return true;
    }
    if (child.seededPrompt !== undefined && child.seededPrompt === normalized) {
      child.seededPrompt = undefined;
      return true;
    }
    return false;
  };

  const ingestJsonlLine = (child: ChildTaskState, rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("{")) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    const entry = record(parsed);
    if (entry.type !== "message") return;
    const entryId = string(entry.id);
    if (entryId && child.seenEntryIds.has(entryId)) return;
    if (entryId) child.seenEntryIds.add(entryId);
    const msg = record(entry.message);
    const role = string(msg.role);
    const stamp = parseTimestamp(entry.timestamp, now());
    const ctx = currentItemContext(child);
    const keyBase = entryId ?? `seq-${child.itemOrdinal + 1}`;

    if (role === "user") {
      const text = contentText(msg.content);
      if (consumeSkipUserText(child, text)) return;
      child.itemOrdinal += 1;
      const itemId = TurnItemId.make(`${child.childProviderThreadId}:u:${keyBase}`);
      const messageId = MessageId.make(itemId);
      const artifacts = makeSubagentConversationArtifacts({
        messageId,
        turnItemId: itemId,
        threadId: child.childThreadId,
        rootNodeId: ctx.nodeId,
        providerThreadId: child.childProviderThreadId,
        providerTurnId: ctx.providerTurnId,
        nativeItemRef: ref(keyBase),
        role: "user",
        text,
        ordinal: child.itemOrdinal,
        now: stamp,
      });
      options.publish({ type: "message.updated", driver, message: artifacts.message });
      emitChildTurnItem(child, artifacts.turnItem);
      return;
    }

    if (role === "assistant") {
      const blocks = Array.isArray(msg.content) ? msg.content.map(record) : [];
      let blockIndex = 0;
      for (const block of blocks) {
        blockIndex += 1;
        const blockType = string(block.type);
        if (blockType === "thinking") {
          const thinking = string(block.thinking);
          if (!thinking) continue;
          child.itemOrdinal += 1;
          const id = TurnItemId.make(`${child.childProviderThreadId}:t:${keyBase}:${blockIndex}`);
          emitChildTurnItem(child, {
            id,
            threadId: child.childThreadId,
            runId: ctx.runId,
            nodeId: ctx.nodeId,
            providerThreadId: child.childProviderThreadId,
            providerTurnId: ctx.providerTurnId,
            nativeItemRef: ref(`${keyBase}:${blockIndex}`),
            parentItemId: null,
            ordinal: child.itemOrdinal,
            type: "reasoning",
            status: "completed",
            title: null,
            text: thinking,
            streaming: false,
            startedAt: stamp,
            completedAt: stamp,
            updatedAt: stamp,
          });
        } else if (blockType === "text") {
          const text = string(block.text);
          if (!text) continue;
          child.itemOrdinal += 1;
          const id = TurnItemId.make(`${child.childProviderThreadId}:a:${keyBase}:${blockIndex}`);
          const messageId = MessageId.make(id);
          const item: Extract<OrchestrationV2TurnItem, { type: "assistant_message" }> = {
            id,
            threadId: child.childThreadId,
            runId: ctx.runId,
            nodeId: ctx.nodeId,
            providerThreadId: child.childProviderThreadId,
            providerTurnId: ctx.providerTurnId,
            nativeItemRef: ref(`${keyBase}:${blockIndex}`),
            parentItemId: null,
            ordinal: child.itemOrdinal,
            type: "assistant_message",
            messageId,
            status: "completed",
            title: null,
            text,
            streaming: false,
            startedAt: stamp,
            completedAt: stamp,
            updatedAt: stamp,
          };
          emitChildTurnItem(child, item);
          options.publish({
            type: "message.updated",
            driver,
            message: {
              id: messageId,
              threadId: child.childThreadId,
              runId: ctx.runId,
              nodeId: ctx.nodeId,
              role: "assistant",
              createdBy: "agent",
              creationSource: "provider",
              text,
              attachments: [],
              streaming: false,
              createdAt: stamp,
              updatedAt: stamp,
            },
          });
          if (child.activeTurn !== undefined) {
            child.activeTurn.lastAssistantItem = item;
            child.activeTurn.emittedAssistantInTurn = true;
          }
        } else if (blockType === "toolCall") {
          const toolCallId = string(block.id) ?? `${keyBase}:${blockIndex}`;
          const toolName = string(block.name) ?? "tool";
          const input = record(block.arguments);
          const title = string(input.summary) ?? string(input.description) ?? toolName;
          const fileName =
            toolName === "edit" || toolName === "write" || toolName === "apply_patch"
              ? (string(input.path) ?? string(input.file_path))
              : undefined;
          child.itemOrdinal += 1;
          const baseItem = {
            id: TurnItemId.make(`${child.childProviderThreadId}:tc:${toolCallId}`),
            threadId: child.childThreadId,
            runId: ctx.runId,
            nodeId: ctx.nodeId,
            providerThreadId: child.childProviderThreadId,
            providerTurnId: ctx.providerTurnId,
            nativeItemRef: ref(toolCallId),
            parentItemId: null,
            ordinal: child.itemOrdinal,
            status: "running" as const,
            title,
            startedAt: stamp,
            completedAt: null,
            updatedAt: stamp,
          };
          let toolItem: OrchestrationV2TurnItem;
          if (toolName === "bash" || toolName === "powershell") {
            toolItem = {
              ...baseItem,
              type: "command_execution",
              input: string(input.command) ?? "",
            };
          } else if (fileName !== undefined) {
            const diffStr = toolName === "apply_patch" ? string(input.patch) : undefined;
            const newStr = toolName === "write" ? string(input.content) : undefined;
            toolItem = {
              ...baseItem,
              type: "file_change",
              fileName,
              ...(diffStr ? { diffStr } : {}),
              ...(newStr ? { newStr } : {}),
            };
          } else {
            toolItem = {
              ...baseItem,
              type: "dynamic_tool",
              toolName,
              input,
            };
          }
          child.toolItems.set(toolCallId, toolItem);
          emitChildTurnItem(child, toolItem);
          if (child.status === "running" && title && child.progress !== title) {
            child.progress = title;
            emitParentSubagentRow(child, stamp);
          }
        }
      }
      return;
    }

    if (role === "toolResult") {
      const toolCallId = string(msg.toolCallId);
      if (!toolCallId) return;
      const existing = child.toolItems.get(toolCallId);
      if (existing === undefined) return;
      const output = contentText(msg.content);
      const details = record(msg.details);
      const isError = msg.isError === true;
      const status = isError ? ("failed" as const) : ("completed" as const);
      let updated: OrchestrationV2TurnItem;
      if (existing.type === "command_execution") {
        const exitCode = num(details.exitCode);
        updated = {
          ...existing,
          status,
          completedAt: stamp,
          updatedAt: stamp,
          ...(output ? { output } : {}),
          ...(exitCode === undefined ? {} : { exitCode }),
        };
      } else if (existing.type === "file_change") {
        const diffStr = string(details.patch) ?? existing.diffStr;
        updated = {
          ...existing,
          status,
          completedAt: stamp,
          updatedAt: stamp,
          ...(diffStr ? { diffStr } : {}),
        };
      } else if (existing.type === "dynamic_tool") {
        const resultOutput = msg.content
          ? output && toolOutputImages(msg.content).length === 0
            ? output
            : msg.content
          : undefined;
        updated = {
          ...existing,
          status,
          completedAt: stamp,
          updatedAt: stamp,
          ...(resultOutput === undefined ? {} : { output: resultOutput }),
        };
      } else {
        return;
      }
      child.toolItems.set(toolCallId, updated);
      emitChildTurnItem(child, updated);
    }
  };

  const readAvailableJsonl = (child: ChildTaskState) => {
    if (disposed) return;
    if (child.sessionFilePath === null) {
      child.sessionFilePath = findChildSessionFile(stateDir, child.taskId);
      if (child.sessionFilePath === null) return;
    }
    let fd: number | undefined;
    try {
      const stat = NodeFS.statSync(child.sessionFilePath);
      if (stat.size <= child.byteOffset) return;
      const length = stat.size - child.byteOffset;
      const buffer = Buffer.allocUnsafe(length);
      fd = NodeFS.openSync(child.sessionFilePath, "r");
      const bytesRead = NodeFS.readSync(fd, buffer, 0, length, child.byteOffset);
      if (bytesRead <= 0) return;
      child.byteOffset += bytesRead;
      const text = child.remainder + buffer.subarray(0, bytesRead).toString("utf8");
      const lines = text.split("\n");
      child.remainder = lines.pop() ?? "";
      for (const line of lines) {
        ingestJsonlLine(child, line);
      }
    } catch {
      return;
    } finally {
      if (fd !== undefined) {
        closeFdSafely(fd);
      }
    }
  };

  const attachDirectoryWatcher = (child: ChildTaskState) => {
    if (child.watcher !== undefined) return;
    const dir = childSessionDirectory(stateDir, child.taskId);
    if (!NodeFS.existsSync(dir)) return;
    try {
      const watcher = NodeFS.watch(dir, () => readAvailableJsonl(child));
      watcher.on("error", () => {
        if (child.watcher === watcher) {
          closeWatcherSafely(watcher);
          child.watcher = undefined;
        }
      });
      child.watcher = watcher;
    } catch {
      return;
    }
  };

  const ensureWatching = (child: ChildTaskState) => {
    if (disposed) return;
    readAvailableJsonl(child);
    attachDirectoryWatcher(child);
    if (child.pollTimer === undefined) {
      child.pollTimer = setInterval(() => {
        if (disposed) {
          stopWatching(child);
          return;
        }
        readAvailableJsonl(child);
        attachDirectoryWatcher(child);
      }, POLL_INTERVAL_MS);
    }
  };

  const finishActiveChildTurn = (
    child: ChildTaskState,
    outcome: "completed" | "failed" | "interrupted",
    optionsArg?: { readonly broken?: boolean; readonly failureMessage?: string },
  ) => {
    const active = child.activeTurn;
    if (active === undefined) return;
    readAvailableJsonl(child);
    const stamp = now();
    if (outcome === "completed" && !active.emittedAssistantInTurn && child.result) {
      child.itemOrdinal += 1;
      const id = TurnItemId.make(`${active.turn.id}:final`);
      const messageId = MessageId.make(id);
      const item: Extract<OrchestrationV2TurnItem, { type: "assistant_message" }> = {
        id,
        threadId: child.childThreadId,
        runId: active.input.runId,
        nodeId: active.input.rootNodeId,
        providerThreadId: child.childProviderThreadId,
        providerTurnId: active.turn.id,
        nativeItemRef: ref(`${child.taskId}:final:${active.input.runOrdinal}`),
        parentItemId: null,
        ordinal: child.itemOrdinal,
        type: "assistant_message",
        messageId,
        status: "completed",
        title: null,
        text: child.result,
        streaming: false,
        phase: "final_answer",
        startedAt: stamp,
        completedAt: stamp,
        updatedAt: stamp,
      };
      emitChildTurnItem(child, item);
      options.publish({
        type: "message.updated",
        driver,
        message: {
          id: messageId,
          threadId: child.childThreadId,
          runId: active.input.runId,
          nodeId: active.input.rootNodeId,
          role: "assistant",
          createdBy: "agent",
          creationSource: "provider",
          text: child.result,
          attachments: [],
          streaming: false,
          createdAt: stamp,
          updatedAt: stamp,
        },
      });
      active.lastAssistantItem = item;
      active.emittedAssistantInTurn = true;
    } else if (outcome === "completed" && active.lastAssistantItem !== undefined) {
      emitChildTurnItem(child, {
        ...active.lastAssistantItem,
        phase: "final_answer",
        updatedAt: stamp,
      });
    }
    const turnStatus = outcome === "interrupted" ? "interrupted" : outcome;
    options.publish({
      type: "provider_turn.updated",
      driver,
      threadId: child.childThreadId,
      providerTurn: {
        ...active.turn,
        status: turnStatus,
        completedAt: stamp,
      },
    });
    const base = {
      type: "turn.terminal" as const,
      driver,
      providerThreadId: active.input.providerThread.id,
      providerTurnId: active.turn.id,
      runOrdinal: active.input.runOrdinal,
      threadDisposition: optionsArg?.broken ? ("broken" as const) : ("reusable" as const),
    };
    if (outcome === "failed") {
      child.itemOrdinal += 1;
      options.publish({
        ...base,
        status: "failed",
        failureItemOrdinal: child.itemOrdinal,
        failure: {
          class: optionsArg?.broken ? "transport_error" : "provider_error",
          message:
            optionsArg?.failureMessage ??
            child.result ??
            "OmO subagent could not complete the response.",
          code: null,
          retryable: null,
        },
      });
    } else {
      options.publish({
        ...base,
        status: outcome,
        failure: null,
      });
    }
    child.activeTurn = undefined;
    stopWatching(child);
  };

  const getOrCreateChild = (
    taskId: string,
    snapshot: OmoTaskSnapshot | undefined,
    anchor: ParentTurnAnchor | undefined,
  ): ChildTaskState => {
    const existing = byTaskId.get(taskId);
    if (existing !== undefined) return existing;
    nextOrdinal += 1;
    const stamp = now();
    const firstRow = options.taskRows.get(taskId);
    const baseRow = firstRow
      ? { ...firstRow, updatedAt: stamp }
      : anchor
        ? anchor.base(taskId)
        : undefined;
    const subagentId = baseRow
      ? NodeId.make(baseRow.id)
      : derive.nodeFromProviderItem({ driver, nativeItemId: taskId });
    const childThreadId = derive.subagentThread({
      driver,
      nativeThreadId: taskId,
      providerInstanceId: options.instanceId,
    });
    const childProviderThreadId = derive.providerThread({
      driver,
      nativeThreadId: taskId,
      providerInstanceId: options.instanceId,
    });
    const childRootNodeId = derive.nodeFromProviderItem({
      driver,
      nativeItemId: `${taskId}:root`,
    });
    const nativeTurnId = derive.providerTurn({
      driver,
      nativeTurnId: `${taskId}:native`,
    });
    const entry = snapshot?.entry ?? {};
    const title = snapshot?.title ?? taskId;
    const model = modelFromEntry(entry);
    const agent = string(entry.category) ?? string(entry.agent_type);
    const prompt = string(entry.prompt) ?? "";
    const status = snapshot?.status ?? "running";
    const providerThread: OrchestrationV2ProviderThread = {
      id: childProviderThreadId,
      driver,
      providerInstanceId: options.instanceId,
      providerSessionId: options.providerSessionId,
      appThreadId: childThreadId,
      ownerNodeId: subagentId,
      nativeThreadRef: ref(taskId),
      nativeConversationHeadRef: null,
      status: status === "running" ? "active" : "idle",
      firstRunOrdinal: null,
      lastRunOrdinal: null,
      handoffIds: [],
      forkedFrom: null,
      pendingBackgroundTasks: [],
      contextUsage: null,
      nativeMetadata: null,
      goal: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    const parentRow: Extract<OrchestrationV2TurnItem, { type: "subagent" }> | undefined = baseRow
      ? {
          ...baseRow,
          type: "subagent",
          status,
          title,
          completedAt: status === "running" ? null : stamp,
          subagentId,
          origin: "provider_native",
          driver,
          providerInstanceId: options.instanceId,
          childThreadId,
          prompt,
          result: resultFromEntry(entry),
          progress: string(entry.progress) ?? String(entry.status ?? "running"),
        }
      : undefined;
    const state: ChildTaskState = {
      taskId,
      ordinal: nextOrdinal,
      childThreadId,
      childProviderThreadId,
      childRootNodeId,
      nativeTurnId,
      subagentId,
      appThread: undefined,
      providerThread,
      parentRow,
      parentNodeId: anchor?.rootNodeId,
      status,
      lastUpdatedAtRaw: string(entry.updated_at),
      title,
      model,
      agent,
      prompt,
      progress: string(entry.progress) ?? String(entry.status ?? "running"),
      toolCalls: num(record(entry.run_stats).tool_calls),
      result: resultFromEntry(entry),
      startedAt: baseRow?.startedAt ?? stamp,
      completedAt: status === "running" ? null : stamp,
      emittedThread: false,
      emittedNativeTurn: false,
      seededPrompt: undefined,
      activeTurn: undefined,
      skipNextUserTexts: [],
      sessionFilePath: null,
      byteOffset: 0,
      remainder: "",
      itemOrdinal: 0,
      seenEntryIds: new Set(),
      toolItems: new Map(),
      watcher: undefined,
      pollTimer: undefined,
    };
    byTaskId.set(taskId, state);
    byChildThreadId.set(childThreadId, state);
    byProviderThreadId.set(childProviderThreadId, state);
    return state;
  };

  const ensureChildThreadEmitted = (child: ChildTaskState, stamp: DateTime.Utc) => {
    const parent = parentAppThread;
    if (parent === undefined) return;
    const title = subagentThreadTitle({
      parentTitle: parent.title,
      title: child.title,
      prompt: child.prompt,
      ordinal: child.ordinal,
    });
    const modelSelection = {
      instanceId: options.instanceId,
      model: child.model ?? parent.modelSelection.model,
    };
    const nextThread =
      child.appThread === undefined
        ? makeSubagentChildThread({
            parentThread: parent,
            childThreadId: child.childThreadId,
            parentNodeId: child.subagentId,
            activeProviderThreadId: child.childProviderThreadId,
            providerInstanceId: options.instanceId,
            modelSelection,
            title,
            now: stamp,
            createdBy: "agent",
            creationSource: "provider",
          })
        : child.appThread.title === title &&
            child.appThread.modelSelection.model === modelSelection.model
          ? child.appThread
          : {
              ...child.appThread,
              title,
              modelSelection,
              updatedAt: stamp,
            };
    const changed = !child.emittedThread || nextThread !== child.appThread;
    child.appThread = nextThread;
    if (changed) {
      child.emittedThread = true;
      options.publish({ type: "app_thread.created", driver, appThread: nextThread });
    }
    if (child.prompt && child.seededPrompt === undefined && child.itemOrdinal === 0) {
      child.seededPrompt = child.prompt.trim();
      child.itemOrdinal += 1;
      const itemId = TurnItemId.make(`${child.childProviderThreadId}:prompt`);
      const artifacts = makeSubagentConversationArtifacts({
        messageId: MessageId.make(itemId),
        turnItemId: itemId,
        threadId: child.childThreadId,
        rootNodeId: child.childRootNodeId,
        providerThreadId: child.childProviderThreadId,
        providerTurnId: child.nativeTurnId,
        nativeItemRef: ref(`${child.taskId}:prompt`),
        role: "user",
        text: child.prompt,
        ordinal: child.itemOrdinal,
        now: child.startedAt,
      });
      options.publish({ type: "message.updated", driver, message: artifacts.message });
      emitChildTurnItem(child, artifacts.turnItem);
    }
  };

  const syncTasks = (
    tasks: ReadonlyArray<OmoTaskSnapshot>,
    anchor: ParentTurnAnchor | undefined = lastParentAnchor,
  ) => {
    if (disposed) return;
    if (anchor !== undefined) setParentAnchor(anchor);
    const stamp = now();
    for (const task of tasks) {
      if (task.kind === "dag") {
        if (anchor === undefined) continue;
        const first = options.taskRows.get(task.key);
        const row = first ? { ...first, updatedAt: stamp } : anchor.base(task.key);
        const subagentId = NodeId.make(row.id);
        const completedAt = task.status === "running" ? null : stamp;
        const prompt = string(task.entry.prompt) ?? "";
        const result = resultFromEntry(task.entry);
        const progress =
          string(task.entry.progress) ??
          (task.entry.counts
            ? JSON.stringify(task.entry.counts)
            : String(task.entry.status ?? "running"));
        options.publish({
          type: "subagent.updated",
          driver,
          subagent: {
            id: subagentId,
            threadId: row.threadId,
            runId: row.runId,
            parentNodeId: anchor.rootNodeId,
            origin: "provider_native",
            createdBy: "agent",
            driver,
            providerInstanceId: options.instanceId,
            providerThreadId: row.providerThreadId,
            childThreadId: null,
            nativeTaskRef: ref(task.key),
            prompt,
            title: task.title,
            model: modelFromEntry(task.entry),
            status: task.status,
            progress,
            result,
            startedAt: row.startedAt,
            completedAt,
            updatedAt: stamp,
          },
        });
        const turnItem: Extract<OrchestrationV2TurnItem, { type: "subagent" }> = {
          ...row,
          type: "subagent",
          status: task.status,
          title: task.title,
          completedAt,
          subagentId,
          origin: "provider_native",
          driver,
          providerInstanceId: options.instanceId,
          childThreadId: null,
          prompt,
          result,
          progress,
        };
        options.taskRows.set(task.key, turnItem);
        options.publish({ type: "turn_item.updated", driver, turnItem });
        continue;
      }

      const child = getOrCreateChild(task.key, task, anchor);
      const updatedAtRaw = string(task.entry.updated_at);
      const nextModel = modelFromEntry(task.entry);
      const nextAgent = string(task.entry.category) ?? string(task.entry.agent_type);
      const nextPrompt = string(task.entry.prompt);
      const nextResult = resultFromEntry(task.entry);
      const nextToolCalls = num(record(task.entry.run_stats).tool_calls);
      const explicitProgress = string(task.entry.progress);
      child.title = task.title;
      if (nextModel !== null) child.model = nextModel;
      if (nextAgent !== undefined) child.agent = nextAgent;
      if (nextPrompt !== undefined && nextPrompt.length > 0) child.prompt = nextPrompt;
      if (nextResult !== null) child.result = nextResult;
      if (nextToolCalls !== undefined) child.toolCalls = nextToolCalls;
      if (explicitProgress !== undefined) {
        child.progress = explicitProgress;
      } else if (task.status !== "running") {
        child.progress = String(task.entry.status ?? task.status);
      }
      child.status = task.status;
      child.completedAt = task.status === "running" ? null : stamp;
      child.lastUpdatedAtRaw = updatedAtRaw ?? child.lastUpdatedAtRaw;

      ensureChildThreadEmitted(child, stamp);
      emitParentSubagentRow(child, stamp);

      if (task.status === "running") {
        if (child.activeTurn !== undefined) {
          child.activeTurn.sawRunningAfterSend = true;
        }
        emitChildNativeStatus(child, stamp);
        ensureWatching(child);
      } else {
        readAvailableJsonl(child);
        if (child.activeTurn !== undefined) {
          const isStalePreSendSnapshot =
            !child.activeTurn.sawRunningAfterSend &&
            child.activeTurn.baselineUpdatedAt !== undefined &&
            updatedAtRaw === child.activeTurn.baselineUpdatedAt;
          if (!isStalePreSendSnapshot) {
            const outcome =
              task.status === "failed"
                ? "failed"
                : task.status === "cancelled" || child.activeTurn.interrupted
                  ? "interrupted"
                  : "completed";
            finishActiveChildTurn(child, outcome);
            emitChildNativeStatus(child, stamp);
          }
        } else {
          if (task.status === "completed" && child.result && child.emittedThread) {
            const fallbackId = TurnItemId.make(`${child.childProviderThreadId}:final-response`);
            if (!child.seenEntryIds.has(fallbackId) && child.itemOrdinal <= 1) {
              child.seenEntryIds.add(fallbackId);
              child.itemOrdinal += 1;
              const messageId = MessageId.make(fallbackId);
              const artifacts = makeSubagentConversationArtifacts({
                messageId,
                turnItemId: fallbackId,
                threadId: child.childThreadId,
                rootNodeId: child.childRootNodeId,
                providerThreadId: child.childProviderThreadId,
                providerTurnId: child.nativeTurnId,
                nativeItemRef: ref(`${child.taskId}:final-response`),
                role: "assistant",
                text: child.result,
                ordinal: child.itemOrdinal,
                now: stamp,
              });
              options.publish({ type: "message.updated", driver, message: artifacts.message });
              emitChildTurnItem(child, artifacts.turnItem);
            }
          }
          emitChildNativeStatus(child, stamp);
          stopWatching(child);
        }
      }
    }
  };

  const adoptChildThread = (
    input: Adapter.ProviderAdapterV2EnsureThreadInput,
  ): OrchestrationV2ProviderThread | undefined => {
    const existing = input.existingProviderThread;
    const knownByThread = byChildThreadId.get(input.threadId);
    if (knownByThread !== undefined) {
      return knownByThread.providerThread;
    }
    const taskId = existing?.nativeThreadRef?.nativeId;
    if (existing === undefined || taskId == null || !taskId.startsWith("st_")) {
      return undefined;
    }
    const child = getOrCreateChild(taskId, undefined, undefined);
    const adopted: OrchestrationV2ProviderThread = {
      ...existing,
      driver,
      providerInstanceId: options.instanceId,
      providerSessionId: options.providerSessionId,
      appThreadId: input.threadId,
      nativeThreadRef: ref(taskId),
      updatedAt: now(),
    };
    child.providerThread = adopted;
    byChildThreadId.set(input.threadId, child);
    byProviderThreadId.set(adopted.id, child);
    return adopted;
  };

  const startChildTurn = Effect.fn("OmoSubagents.startChildTurn")(function* (
    turnInput: Adapter.ProviderAdapterV2TurnInput,
    messageText: string,
    toError: (detail: string) => Adapter.ProviderAdapterProtocolError,
  ) {
    const taskId = resolveTaskIdFromProviderThread(turnInput.providerThread);
    if (taskId === undefined) {
      return yield* toError("Unknown OmO subagent thread.");
    }
    const child = getOrCreateChild(taskId, undefined, undefined);
    child.providerThread = {
      ...turnInput.providerThread,
      providerSessionId: options.providerSessionId,
      status: "active",
      updatedAt: now(),
    };
    byChildThreadId.set(turnInput.threadId, child);
    byProviderThreadId.set(turnInput.providerThread.id, child);

    if (child.activeTurn !== undefined) {
      return yield* toError("A turn is already running on this OmO subagent.");
    }
    const stamp = now();
    const turn: OrchestrationV2ProviderTurn = {
      id: ProviderTurnId.make(`${turnInput.runId}:attempt:${turnInput.attemptId}`),
      providerThreadId: turnInput.providerThread.id,
      nodeId: turnInput.rootNodeId,
      runAttemptId: turnInput.attemptId,
      nativeTurnRef: null,
      ordinal: turnInput.providerTurnOrdinal,
      status: "running",
      startedAt: stamp,
      completedAt: null,
    };
    const wasRunning = child.status === "running";
    child.activeTurn = {
      input: turnInput,
      turn,
      baselineUpdatedAt: child.lastUpdatedAtRaw,
      sawRunningAfterSend: wasRunning,
      lastAssistantItem: undefined,
      emittedAssistantInTurn: false,
      interrupted: false,
    };
    const trimmed = messageText.trim();
    if (trimmed) child.skipNextUserTexts.push(trimmed);

    options.publish({
      type: "provider_thread.updated",
      driver,
      providerThread: child.providerThread,
    });
    options.publish({
      type: "provider_turn.updated",
      driver,
      threadId: turnInput.threadId,
      providerTurn: turn,
    });
    ensureWatching(child);

    const rawReply = yield* Effect.tryPromise({
      try: (signal) =>
        options.requestExtension("omo.task.send", { to: taskId, message: messageText }, signal),
      catch: (error) =>
        toError(
          error instanceof Error && error.message
            ? error.message
            : "Could not send message to OmO subagent.",
        ),
    }).pipe(
      Effect.onError((cause) =>
        Effect.sync(() => {
          const msg = cause instanceof Error ? cause.message : "Could not message OmO subagent.";
          finishActiveChildTurn(child, "failed", { failureMessage: msg });
        }),
      ),
    );
    const reply = record(rawReply);
    const kind = string(reply.kind);
    if (kind !== undefined && !ACCEPTED_SEND_KINDS.has(kind)) {
      const reason =
        string(reply.reason) ?? string(reply.detail) ?? `OmO rejected subagent message (${kind}).`;
      finishActiveChildTurn(child, "failed", { failureMessage: reason });
      return;
    }
    if (kind === "revived" || kind === "steered" || kind === "continued") {
      if (child.activeTurn !== undefined) {
        child.activeTurn.sawRunningAfterSend = true;
        child.status = "running";
        child.completedAt = null;
        emitParentSubagentRow(child, now());
      }
    }
  });

  const steerChildTurn = Effect.fn("OmoSubagents.steerChildTurn")(function* (
    steerInput: Adapter.ProviderAdapterV2SteerInput,
    messageText: string,
    toError: (detail: string) => Adapter.ProviderAdapterProtocolError,
  ) {
    const taskId = resolveTaskIdFromProviderThread(steerInput.providerThread);
    if (taskId === undefined) {
      return yield* toError("Unknown OmO subagent thread.");
    }
    const child = byTaskId.get(taskId);
    const trimmed = messageText.trim();
    if (child !== undefined && trimmed) {
      child.skipNextUserTexts.push(trimmed);
    }
    const rawReply = yield* Effect.tryPromise({
      try: (signal) =>
        options.requestExtension("omo.task.send", { to: taskId, message: messageText }, signal),
      catch: (error) =>
        toError(
          error instanceof Error && error.message ? error.message : "Could not steer OmO subagent.",
        ),
    });
    const reply = record(rawReply);
    const kind = string(reply.kind);
    if (kind !== undefined && !ACCEPTED_SEND_KINDS.has(kind)) {
      return yield* toError(
        string(reply.reason) ?? string(reply.detail) ?? `OmO rejected subagent steer (${kind}).`,
      );
    }
    options.publish({
      type: "steer.updated",
      driver,
      threadId: steerInput.threadId,
      runId: steerInput.runId,
      messageId: steerInput.message.messageId,
      status: "completed",
    });
  });

  const cancelTask = Effect.fn("OmoSubagents.cancelTask")(function* (
    taskId: string,
    toError: (detail: string) => Adapter.ProviderAdapterProtocolError,
  ) {
    const child = byTaskId.get(taskId);
    if (child?.activeTurn !== undefined) {
      child.activeTurn.interrupted = true;
    }
    const rawReply = yield* Effect.tryPromise({
      try: (signal) =>
        options.requestExtension(
          "omo.task.cancel",
          { task_id: taskId, reason: "Stopped by user." },
          signal,
        ),
      catch: (error) =>
        toError(
          error instanceof Error && error.message ? error.message : "Could not stop OmO subagent.",
        ),
    });
    const reply = record(rawReply);
    const kind = string(reply.kind);
    if (kind === "not_found" || kind === "unavailable" || kind === "invalid_arguments") {
      return yield* toError(string(reply.reason) ?? `Could not stop OmO subagent (${kind}).`);
    }
    const stamp = now();
    if (child !== undefined) {
      readAvailableJsonl(child);
      child.status = "cancelled";
      child.completedAt = stamp;
      child.progress = "cancelled";
      if (child.activeTurn !== undefined) {
        finishActiveChildTurn(child, "interrupted");
      }
      emitParentSubagentRow(child, stamp);
      emitChildNativeStatus(child, stamp);
      stopWatching(child);
    }
    return {
      status: "cancelled",
      completedAt: stamp,
      result: child?.result ?? null,
    } satisfies Adapter.ProviderAdapterV2SubagentOutcome;
  });

  const hasActiveChildTurns = (): boolean => {
    for (const child of byTaskId.values()) {
      if (child.activeTurn !== undefined) return true;
    }
    return false;
  };

  const dispose = (reason?: string) => {
    disposed = true;
    for (const child of byTaskId.values()) {
      stopWatching(child);
      if (child.activeTurn !== undefined) {
        finishActiveChildTurn(child, "failed", {
          broken: true,
          ...(reason ? { failureMessage: reason } : {}),
        });
      }
    }
  };

  const childThreadIdFor = (taskId: string): ThreadId | undefined =>
    byTaskId.get(taskId)?.childThreadId;

  return {
    stateDir,
    setParentAppThread,
    setParentAnchor,
    syncTasks,
    childThreadIdFor,
    isChildProviderThread,
    isChildThreadId,
    resolveTaskIdFromProviderThread,
    adoptChildThread,
    startChildTurn,
    steerChildTurn,
    cancelTask,
    hasActiveChildTurns,
    dispose,
  };
}
