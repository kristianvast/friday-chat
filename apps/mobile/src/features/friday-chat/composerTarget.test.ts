import {
  CASUAL_PROVIDER_INSTANCE_ID,
  EnvironmentId,
  ProjectId,
  type ServerConfig,
} from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { ChatEngine } from "./chatEngine";
import { createMemoryChatStorage } from "./chatStore";
import type { ChatTools, TurnTransport } from "./chatTypes";
import {
  buildMacAgentOutboxMessage,
  COMPLEX_AGENT_INSTANCE_ID,
  createUnpairedDispatchFlusher,
  providerInstanceIdForTarget,
  resolveMacAgentTarget,
} from "./macAgentTarget";

function makeProject(environmentId: string, projectId: string, title: string): EnvironmentProject {
  return {
    environmentId: EnvironmentId.make(environmentId),
    id: ProjectId.make(projectId),
    title,
    workspaceRoot: `/Users/dev/${title}`,
    scripts: [],
  } as unknown as EnvironmentProject;
}

const emptyTurns: TurnTransport = {
  async *events() {},
};

const emptyTools: ChatTools = {
  declarations: async () => [],
  label: () => "",
  run: async () => ({}),
};

describe("mac agent dispatch targeting", () => {
  it("maps casual and complex to their provider instance ids", () => {
    expect(providerInstanceIdForTarget("casual")).toBe(CASUAL_PROVIDER_INSTANCE_ID);
    expect(providerInstanceIdForTarget("complex")).toBe(COMPLEX_AGENT_INSTANCE_ID);
  });

  it("prefers a connected environment project and marks offline environments as disconnected", () => {
    const offlineEnv = EnvironmentId.make("env-offline");
    const onlineEnv = EnvironmentId.make("env-online");
    const offlineProject = makeProject("env-offline", "proj-1", "OfflineRepo");
    const onlineProject = makeProject("env-online", "proj-2", "OnlineRepo");

    const connectedTarget = resolveMacAgentTarget({
      target: "complex",
      environments: [
        { environmentId: offlineEnv, connectionState: "offline" },
        { environmentId: onlineEnv, connectionState: "connected" },
      ],
      projects: [offlineProject, onlineProject],
      serverConfigs: new Map<EnvironmentId, ServerConfig>(),
    });

    expect(connectedTarget?.environmentId).toBe(onlineEnv);
    expect(connectedTarget?.connected).toBe(true);
    expect(connectedTarget?.modelSelection.instanceId).toBe(COMPLEX_AGENT_INSTANCE_ID);

    const queuedTarget = resolveMacAgentTarget({
      target: "casual",
      environments: [{ environmentId: offlineEnv, connectionState: "offline" }],
      projects: [offlineProject],
      serverConfigs: new Map<EnvironmentId, ServerConfig>(),
    });

    expect(queuedTarget?.environmentId).toBe(offlineEnv);
    expect(queuedTarget?.connected).toBe(false);
    expect(queuedTarget?.modelSelection.instanceId).toBe(CASUAL_PROVIDER_INSTANCE_ID);

    const outboxMessage = buildMacAgentOutboxMessage({
      text: "Check the failing CI job",
      resolved: queuedTarget!,
      metadata: {
        commandId: "cmd-1",
        messageId: "msg-1",
        threadId: "thread-1",
        createdAt: "2026-12-07T12:00:00.000Z",
      },
    });
    expect(outboxMessage.text).toBe("Check the failing CI job");
    expect(outboxMessage.creation?.projectId).toBe(offlineProject.id);
    expect(outboxMessage.modelSelection?.instanceId).toBe(CASUAL_PROVIDER_INSTANCE_ID);
  });

  it("returns null when no pickable project exists", () => {
    expect(
      resolveMacAgentTarget({
        target: "complex",
        environments: [],
        projects: [],
        serverConfigs: new Map(),
      }),
    ).toBeNull();
  });

  it("rebuilds unpaired queued dispatches from persisted chat storage after restart and enqueues once", async () => {
    const storage = createMemoryChatStorage();
    const createEngine = () =>
      new ChatEngine({
        storage,
        turns: emptyTurns,
        tools: emptyTools,
        context: () => null,
        persona: () => "You are Friday.",
        flushIntervalMs: 0,
      });

    const firstEngine = createEngine();
    const appended = firstEngine.appendUserMessage("Ship the release build", {
      agentDispatch: { mode: "complex", initialStatus: "queued" },
    });
    const chatId = firstEngine.getSnapshot().chat.id;
    expect(appended).not.toBeNull();

    const enqueued: QueuedThreadMessage[] = [];
    const firstFlusher = createUnpairedDispatchFlusher({
      store: firstEngine,
      resolveTarget: () => null,
      enqueue: async (msg) => {
        enqueued.push(msg);
      },
      makeMetadata: () => ({
        commandId: "cmd-unused",
        messageId: "msg-unused",
        threadId: "thread-unused",
        createdAt: "2026-12-07T12:00:00.000Z",
      }),
    });
    expect(await firstFlusher()).toBe(0);
    expect(enqueued).toHaveLength(0);

    const restartedEngine = createEngine();
    expect(restartedEngine.listUnpairedAgentDispatches()).toEqual([
      {
        chatId,
        chatMessageId: appended!.id,
        text: "Ship the release build",
        mode: "complex",
      },
    ]);

    const macEnv = EnvironmentId.make("mac-env");
    const macProject = makeProject("mac-env", "proj-friday", "FRIDAY");
    let seq = 0;
    const restartedFlusher = createUnpairedDispatchFlusher({
      store: restartedEngine,
      resolveTarget: (target) =>
        resolveMacAgentTarget({
          target,
          environments: [{ environmentId: macEnv, connectionState: "connected" }],
          projects: [macProject],
          serverConfigs: new Map<EnvironmentId, ServerConfig>(),
        }),
      enqueue: async (msg) => {
        enqueued.push(msg);
      },
      makeMetadata: () => {
        seq += 1;
        return {
          commandId: `cmd-${seq}`,
          messageId: `msg-${seq}`,
          threadId: `thread-${seq}`,
          createdAt: "2026-12-07T12:05:00.000Z",
        };
      },
    });

    const [firstCount, secondCount] = await Promise.all([restartedFlusher(), restartedFlusher()]);
    expect(firstCount + secondCount).toBe(1);
    expect(await restartedFlusher()).toBe(0);
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]!.text).toBe("Ship the release build");
    expect(enqueued[0]!.environmentId).toBe(macEnv);
    expect(enqueued[0]!.modelSelection?.instanceId).toBe(COMPLEX_AGENT_INSTANCE_ID);

    await restartedEngine.open(chatId);
    const savedMsg = restartedEngine.getSnapshot().chat.messages.find((m) => m.id === appended!.id);
    expect(savedMsg?.agentDispatch).toEqual({
      mode: "complex",
      environmentId: "mac-env",
      threadId: "thread-1",
      messageId: "msg-1",
      initialStatus: "sent",
    });
    expect(restartedEngine.listUnpairedAgentDispatches()).toEqual([]);
  });
});
