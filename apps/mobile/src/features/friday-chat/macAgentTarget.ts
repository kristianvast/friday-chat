import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  CASUAL_PROVIDER_INSTANCE_ID,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  defaultInstanceIdForDriver,
  MessageId,
  ProviderDriverKind,
  ThreadId,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerConfig,
} from "@t3tools/contracts";

import type { TurnCommandMetadata } from "../../lib/commandMetadata";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import type { ChatAgentDispatch } from "./chatTypes";

export type FridayComposerTarget = "friday" | "casual" | "complex";
export type MacAgentTarget = "casual" | "complex";

export const COMPLEX_AGENT_INSTANCE_ID = defaultInstanceIdForDriver(ProviderDriverKind.make("omo"));

export function isFridayComposerTarget(value: unknown): value is FridayComposerTarget {
  return value === "friday" || value === "casual" || value === "complex";
}

export function providerInstanceIdForTarget(target: MacAgentTarget): ProviderInstanceId {
  return target === "casual" ? CASUAL_PROVIDER_INSTANCE_ID : COMPLEX_AGENT_INSTANCE_ID;
}

export interface MacAgentDispatchEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connectionState: EnvironmentConnectionPhase;
}

export interface ResolvedMacAgentTarget {
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject;
  readonly connected: boolean;
  readonly modelSelection: ModelSelection;
}

export function resolveMacAgentTarget(input: {
  readonly target: MacAgentTarget;
  readonly environments: ReadonlyArray<MacAgentDispatchEnvironment>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly lastProject?: { readonly environmentId: string; readonly projectId: string } | undefined;
}): ResolvedMacAgentTarget | null {
  const connectedIds = new Set(
    input.environments
      .filter((env) => env.connectionState === "connected")
      .map((env) => env.environmentId),
  );
  const pickable = input.projects.filter(isPickableProjectMember);
  if (pickable.length === 0) return null;

  const remembered = input.lastProject
    ? pickable.find(
        (p) =>
          p.environmentId === input.lastProject?.environmentId &&
          p.id === input.lastProject.projectId,
      )
    : undefined;

  const project =
    (remembered && connectedIds.has(remembered.environmentId) ? remembered : undefined) ??
    pickable.find((p) => connectedIds.has(p.environmentId)) ??
    remembered ??
    pickable[0];

  if (!project) return null;

  const serverConfig = input.serverConfigs.get(project.environmentId) ?? null;
  const instanceId = providerInstanceIdForTarget(input.target);
  const provider = serverConfig?.providers.find(
    (candidate) =>
      candidate.instanceId === instanceId &&
      candidate.enabled &&
      candidate.installed &&
      candidate.auth.status !== "unauthenticated",
  );
  const fallbackModel =
    provider?.models.find((m) => m.isDefault)?.slug ?? provider?.models[0]?.slug ?? "default";

  return {
    environmentId: project.environmentId,
    project,
    connected: connectedIds.has(project.environmentId),
    modelSelection: {
      instanceId,
      model: fallbackModel,
    },
  };
}

export function buildMacAgentOutboxMessage(input: {
  readonly text: string;
  readonly resolved: ResolvedMacAgentTarget;
  readonly metadata: TurnCommandMetadata;
}): QueuedThreadMessage {
  return {
    environmentId: input.resolved.environmentId,
    threadId: ThreadId.make(input.metadata.threadId),
    messageId: MessageId.make(input.metadata.messageId),
    commandId: CommandId.make(input.metadata.commandId),
    text: input.text,
    attachments: [],
    modelSelection: input.resolved.modelSelection,
    runtimeMode: DEFAULT_RUNTIME_MODE,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    creation: {
      projectId: input.resolved.project.id,
      projectTitle: input.resolved.project.title,
      projectCwd: input.resolved.project.workspaceRoot,
      workspaceMode: "local",
      branch: null,
      worktreePath: null,
    },
    createdAt: input.metadata.createdAt,
  };
}

export interface PendingUnpairedDispatchRecord {
  readonly chatId: string;
  readonly chatMessageId: string;
  readonly text: string;
  readonly mode: MacAgentTarget;
}

export interface UnpairedDispatchStore {
  listUnpairedAgentDispatches(): ReadonlyArray<PendingUnpairedDispatchRecord>;
  updateMessageAgentDispatch(id: string, dispatch: ChatAgentDispatch, chatId?: string): void;
}

export function createUnpairedDispatchFlusher(deps: {
  readonly store: UnpairedDispatchStore;
  readonly resolveTarget: (target: MacAgentTarget) => ResolvedMacAgentTarget | null;
  readonly enqueue: (message: QueuedThreadMessage) => Promise<void>;
  readonly makeMetadata: () => TurnCommandMetadata;
}) {
  const inFlight = new Set<string>();

  return async function flush(): Promise<number> {
    const pending = deps.store.listUnpairedAgentDispatches();
    let flushed = 0;

    for (const item of pending) {
      if (inFlight.has(item.chatMessageId)) continue;
      const resolved = deps.resolveTarget(item.mode);
      if (!resolved) continue;

      inFlight.add(item.chatMessageId);
      try {
        const outboxMessage = buildMacAgentOutboxMessage({
          text: item.text,
          resolved,
          metadata: deps.makeMetadata(),
        });
        await deps.enqueue(outboxMessage);
        deps.store.updateMessageAgentDispatch(
          item.chatMessageId,
          {
            mode: item.mode,
            environmentId: String(outboxMessage.environmentId),
            threadId: String(outboxMessage.threadId),
            messageId: String(outboxMessage.messageId),
            initialStatus: resolved.connected ? "sent" : "queued",
          },
          item.chatId,
        );
        flushed += 1;
      } finally {
        inFlight.delete(item.chatMessageId);
      }
    }

    return flushed;
  };
}
