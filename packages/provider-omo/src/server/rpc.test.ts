// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import {
  connectOmo,
  OMO_SESSION_LOCKED_EXIT_CODE,
  selectModel,
  type OmoRpcExitInfo,
  type OmoRpcProtocolError,
} from "./rpc.ts";

it("correlates RPC acknowledgements separately from streamed events, then reaps the process", async () => {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-omo-rpc-"));
  let rpc: ReturnType<typeof connectOmo> | undefined;
  try {
    const binary = NodePath.join(cwd, "engine");
    await NodeFSP.writeFile(
      binary,
      `#!/bin/sh
while IFS= read -r line; do
  id=\${line##*\\"id\\":\\"}
  id=\${id%%\\"*}
  case "$line" in
    *set_model*fixture*model*)
      printf '{"id":"%s","type":"response","success":true,"data":{"selected":true}}\\n' "$id" ;;
    *prompt*)
      printf '{"id":"%s","type":"response","success":true}\\n' "$id"
      printf '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Hi"}}\\n'
      printf '{"type":"agent_end","messages":[]}\\n' ;;
    *)
      printf '{"id":"%s","type":"response","success":false}\\n' "$id" ;;
  esac
done
`,
      { mode: 0o700 },
    );
    const events: unknown[] = [];
    let connectionClosed = false;
    const finished = Promise.withResolvers<void>();
    rpc = connectOmo({
      binary,
      cwd,
      env: { PATH: "/usr/bin:/bin", HOME: cwd },
      onEvent(event) {
        events.push(event);
        if (event["type"] === "agent_end") finished.resolve();
      },
      onExit: () => {
        connectionClosed = true;
      },
    });
    await expect(rpc.request({ type: "unknown" })).rejects.toThrow("rejected");
    await selectModel(rpc, "fixture/model");
    await rpc.request({ type: "prompt", message: "Say hi" });
    await finished.promise;
    expect(events).toEqual([
      { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Hi" } },
      { type: "agent_end", messages: [] },
    ]);
    rpc.close();
    await rpc.exited;
    expect(connectionClosed).toBe(true);
    await expect(rpc.request({ type: "get_state" })).rejects.toThrow("not running");
  } finally {
    rpc?.close();
    await NodeFSP.rm(cwd, { recursive: true, force: true });
  }
});

it("records exit code 76 when another process holds the session lock", async () => {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-omo-rpc-lock-"));
  try {
    const binary = NodePath.join(cwd, "engine-locked");
    await NodeFSP.writeFile(binary, `#!/bin/sh\nexit ${OMO_SESSION_LOCKED_EXIT_CODE}\n`, {
      mode: 0o700,
    });
    const rpc = connectOmo({
      binary,
      cwd,
      env: { PATH: "/usr/bin:/bin", HOME: cwd },
      onEvent() {},
      onExit() {},
    });
    await rpc.exited;
    expect(rpc.exitCode()).toBe(OMO_SESSION_LOCKED_EXIT_CODE);
  } finally {
    await NodeFSP.rm(cwd, { recursive: true, force: true });
  }
});

it("handles RPC lines larger than 8 MiB and U+2028/U+2029 inside JSON strings without closing", async () => {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-omo-rpc-large-"));
  let rpc: ReturnType<typeof connectOmo> | undefined;
  try {
    const binary = NodePath.join(cwd, "engine-large");
    await NodeFSP.writeFile(
      binary,
      `#!${process.execPath}
const payload = "A".repeat(10 * 1024 * 1024);
process.stdout.write(JSON.stringify({ type: "turn_end", blob: payload }) + "\\r\\n");
process.stdout.write('{"type":"unicode","text":"line1\\u2028line2\\u2029line3"}\\n');
process.stdout.write("{not-valid-json\\n");
process.stdout.write(JSON.stringify({ type: "agent_end", messages: [] }) + "\\n");
process.stdin.resume();
`,
      { mode: 0o700 },
    );
    const events: Array<Record<string, unknown>> = [];
    const protocolErrors: OmoRpcProtocolError[] = [];
    const exits: OmoRpcExitInfo[] = [];
    const finished = Promise.withResolvers<void>();
    rpc = connectOmo({
      binary,
      cwd,
      env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: cwd },
      onEvent(event) {
        events.push(event);
        if (event["type"] === "agent_end") finished.resolve();
      },
      onExit(info) {
        exits.push(info);
      },
      onProtocolError(detail) {
        protocolErrors.push(detail);
      },
    });
    await finished.promise;
    expect(events.map((event) => event["type"])).toEqual(["turn_end", "unicode", "agent_end"]);
    const blob = events[0]?.["blob"];
    expect(typeof blob === "string" ? blob.length : 0).toBe(10 * 1024 * 1024);
    expect(events[1]?.["text"]).toBe("line1\u2028line2\u2029line3");
    expect(protocolErrors).toHaveLength(1);
    expect(protocolErrors[0]?.preview).toContain("{not-valid-json");
    expect(exits).toEqual([]);
    rpc.close();
    await rpc.exited;
    expect(exits[0]?.expected).toBe(true);
  } finally {
    rpc?.close();
    await NodeFSP.rm(cwd, { recursive: true, force: true });
  }
});

it("reports exit code and captured stderr when the RPC process crashes unexpectedly", async () => {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-omo-rpc-crash-"));
  try {
    const binary = NodePath.join(cwd, "engine-crash");
    await NodeFSP.writeFile(
      binary,
      `#!/bin/sh
echo "fatal: out of heap memory" >&2
exit 42
`,
      { mode: 0o700 },
    );
    const exited = Promise.withResolvers<OmoRpcExitInfo>();
    const rpc = connectOmo({
      binary,
      cwd,
      env: { PATH: "/usr/bin:/bin", HOME: cwd },
      onEvent() {},
      onExit(info) {
        exited.resolve(info);
      },
    });
    const info = await exited.promise;
    await rpc.exited;
    expect(info.expected).toBe(false);
    expect(info.exitCode).toBe(42);
    expect(info.signal).toBeNull();
    expect(info.stderr).toContain("fatal: out of heap memory");
    expect(info.reason).toContain("code 42");
    expect(info.reason).toContain("fatal: out of heap memory");
  } finally {
    await NodeFSP.rm(cwd, { recursive: true, force: true });
  }
});
