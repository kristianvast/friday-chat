import {
  EventId,
  MessageId,
  type ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/** One tool call + optional result from a conversation that happened before its thread ran here. */
export interface ImportedToolCall {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
  readonly output?: string;
  readonly isError?: boolean;
  readonly exitCode?: number;
  readonly fileName?: string;
  readonly diffStr?: string;
  readonly newStr?: string;
  readonly createdAt: string;
}

/** One message of a conversation that happened before its thread ran here. */
export interface ImportedHistoryMessage {
  readonly role: "user" | "assistant" | "reasoning";
  readonly text: string;
  readonly createdAt: string;
}

/**
 * The run-less events for one imported message. A thread marked `v1_import` hands these to its
 * first run as context. `prefix` names the importer, so two importers' ids never collide.
 */
export function importedMessageEvents(input: {
  readonly prefix: string;
  readonly threadId: ThreadId;
  readonly index: number;
  readonly ordinal?: number;
  readonly message: ImportedHistoryMessage;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const ordinal = input.ordinal ?? input.index + 1;
  const suffix = String(input.index).padStart(6, "0");
  const messageId = MessageId.make(`${input.threadId}:${suffix}`);
  const turnItemId = TurnItemId.make(`${input.prefix}:turn-item:${input.threadId}:${suffix}`);
  const at = DateTime.makeUnsafe(input.message.createdAt);
  const common = {
    id: turnItemId,
    threadId: input.threadId,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
  };
  const turnItemEvent = (payload: OrchestrationV2TurnItem): OrchestrationV2DomainEvent => ({
    id: EventId.make(turnItemId),
    type: "turn-item.updated",
    threadId: input.threadId,
    occurredAt: at,
    payload,
  });
  if (input.message.role === "reasoning") {
    return [
      turnItemEvent({ ...common, type: "reasoning", text: input.message.text, streaming: false }),
    ];
  }
  const message: OrchestrationV2ConversationMessage = {
    createdBy: input.message.role === "user" ? "user" : "agent",
    creationSource: "server",
    id: messageId,
    threadId: input.threadId,
    runId: null,
    nodeId: null,
    role: input.message.role,
    text: input.message.text,
    attachments: [],
    streaming: false,
    createdAt: at,
    updatedAt: at,
  };
  const turnItem: OrchestrationV2TurnItem =
    input.message.role === "user"
      ? {
          ...common,
          createdBy: "user",
          creationSource: "server",
          type: "user_message",
          messageId,
          inputIntent: "turn_start",
          text: input.message.text,
          attachments: [],
        }
      : {
          ...common,
          type: "assistant_message",
          messageId,
          text: input.message.text,
          streaming: false,
        };
  return [
    {
      id: EventId.make(`${input.prefix}:message:${input.threadId}:${suffix}`),
      type: "message.updated",
      threadId: input.threadId,
      occurredAt: at,
      payload: message,
    },
    turnItemEvent(turnItem),
  ];
}

export function importedToolCallEvents(input: {
  readonly prefix: string;
  readonly threadId: ThreadId;
  readonly index: number;
  readonly ordinal: number;
  readonly toolCall: ImportedToolCall;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const suffix = String(input.index).padStart(6, "0");
  const turnItemId = TurnItemId.make(`${input.prefix}:turn-item:${input.threadId}:tool:${suffix}`);
  const at = DateTime.makeUnsafe(input.toolCall.createdAt);
  const { toolCall } = input;
  const common = {
    id: turnItemId,
    threadId: input.threadId,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: toolCall.isError ? ("failed" as const) : ("completed" as const),
    title: toolCall.toolName,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
  };
  const payload: OrchestrationV2TurnItem =
    toolCall.toolName === "bash" || toolCall.toolName === "powershell"
      ? {
          ...common,
          type: "command_execution",
          input:
            typeof toolCall.input === "object" &&
            toolCall.input !== null &&
            typeof (toolCall.input as Record<string, unknown>).command === "string"
              ? ((toolCall.input as Record<string, unknown>).command as string)
              : "",
          ...(toolCall.output ? { output: toolCall.output } : {}),
          ...(toolCall.exitCode === undefined ? {} : { exitCode: toolCall.exitCode }),
        }
      : (toolCall.toolName === "edit" ||
            toolCall.toolName === "write" ||
            toolCall.toolName === "apply_patch") &&
          toolCall.fileName
        ? {
            ...common,
            type: "file_change",
            fileName: toolCall.fileName,
            ...(toolCall.diffStr ? { diffStr: toolCall.diffStr } : {}),
            ...(toolCall.newStr ? { newStr: toolCall.newStr } : {}),
          }
        : {
            ...common,
            type: "dynamic_tool",
            toolName: toolCall.toolName,
            input: toolCall.input,
            ...(toolCall.output === undefined ? {} : { output: toolCall.output }),
          };
  return [
    {
      id: EventId.make(turnItemId),
      type: "turn-item.updated",
      threadId: input.threadId,
      occurredAt: at,
      payload,
    },
  ];
}
