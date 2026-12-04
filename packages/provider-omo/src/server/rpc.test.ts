// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { connectOmo, OMO_SESSION_LOCKED_EXIT_CODE, selectModel } from "./rpc.ts";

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
