// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { fridayBridgeSocketPath, fridayReadLine } from "./fridayReadSignal.ts";

const threadId = "thread-1" as never;

describe("fridayReadSignal", () => {
  it("tells Friday about reads and mark-unread only", () => {
    expect(JSON.parse(fridayReadLine({ type: "thread.visit-recorded", threadId })!)).toEqual({
      type: "thread_read",
      thread_id: "thread-1",
      read: true,
    });
    expect(JSON.parse(fridayReadLine({ type: "thread.marked-unread", threadId })!).read).toBe(
      false,
    );
    expect(fridayReadLine({ type: "run.updated", threadId })).toBeNull();
  });

  it("uses FRIDAY_HOME for the bridge socket", () => {
    expect(fridayBridgeSocketPath({ FRIDAY_HOME: "/tmp/friday" })).toBe(
      "/tmp/friday/agent-bridge.sock",
    );
  });

  it("delivers one line a listening socket can read", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "friday-read-"));
    const socketPath = NodePath.join(dir, "agent-bridge.sock");
    const received = new Promise<string>((resolve) => {
      const server = NodeNet.createServer((client) => {
        let data = "";
        client.on("data", (chunk) => (data += chunk));
        client.on("end", () => {
          server.close();
          resolve(data);
        });
      });
      server.listen(socketPath);
    });
    const line = fridayReadLine({ type: "thread.visit-recorded", threadId })!;
    const socket = NodeNet.createConnection(socketPath, () => socket.end(line));
    expect(await received).toBe(line);
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });
});
