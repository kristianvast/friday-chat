// @effect-diagnostics nodeBuiltinImport:off
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

export function fridayBridgeSocketPath(env: NodeJS.ProcessEnv = process.env): string {
  const home =
    env["FRIDAY_HOME"]?.trim() ||
    NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Friday");
  return NodePath.join(home, "agent-bridge.sock");
}

export function fridayReadLine(event: Pick<OrchestrationV2DomainEvent, "type" | "threadId">) {
  const read =
    event.type === "thread.visit-recorded" || event.type === "thread.visited"
      ? true
      : event.type === "thread.marked-unread"
        ? false
        : null;
  return read === null
    ? null
    : JSON.stringify({ type: "thread_read", thread_id: event.threadId, read }) + "\n";
}

const tellFriday = (socketPath: string, line: string) =>
  Effect.sync(() => {
    const socket = NodeNet.createConnection(socketPath, () => socket.end(line));
    // No socket means Friday is not running, and it has no heads to update.
    socket.on("error", () => socket.destroy());
  });

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const socketPath = fridayBridgeSocketPath();
    yield* forkParked(
      Stream.runForEach(threads.streamDomainEvents, (event) => {
        const line = fridayReadLine(event);
        return line === null ? Effect.void : tellFriday(socketPath, line);
      }),
    );
  }),
);
