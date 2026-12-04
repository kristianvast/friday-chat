// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { withOmoAgentDirectory } from "../binary.ts";
import { sessionLaunchEnv } from "./launch.ts";
import { connectOmo } from "./rpc.ts";

it("forwards HOME and OMO_CODING_AGENT_DIR from sessionLaunchEnv into the spawned OmO process so add-on and skill toggles are read", async () => {
  const scratchHome = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-omo-launch-"));
  const agentDir = NodePath.join(scratchHome, "agent");
  let rpc: ReturnType<typeof connectOmo> | undefined;
  try {
    await NodeFSP.mkdir(NodePath.join(scratchHome, ".omo"), { recursive: true });
    await NodeFSP.mkdir(agentDir, { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(scratchHome, ".omo", "omo.json"),
      JSON.stringify({ memory: { enabled: false }, disabled_skills: ["frontend"] }),
    );
    await NodeFSP.writeFile(
      NodePath.join(agentDir, "settings.json"),
      JSON.stringify({ disabledBuiltinExtensions: ["mcp"] }),
    );

    const binary = NodePath.join(scratchHome, "fake-omo");
    await NodeFSP.writeFile(
      binary,
      `#!/bin/sh
while IFS= read -r line; do
  id=\${line##*\\"id\\":\\"}
  id=\${id%%\\"*}
  omo_cfg=$(cat "$HOME/.omo/omo.json")
  agent_cfg=$(cat "$OMO_CODING_AGENT_DIR/settings.json")
  printf '{"id":"%s","type":"response","success":true,"data":{"home":"%s","agentDir":"%s","omo":%s,"settings":%s}}\\n' "$id" "$HOME" "$OMO_CODING_AGENT_DIR" "$omo_cfg" "$agent_cfg"
done
`,
      { mode: 0o700 },
    );

    const baseEnv = withOmoAgentDirectory({
      PATH: "/usr/bin:/bin",
      HOME: scratchHome,
      OMO_AGENT_DIR: agentDir,
    });
    const launchEnv = sessionLaunchEnv(baseEnv, undefined);
    expect(launchEnv["HOME"]).toBe(scratchHome);
    expect(launchEnv["OMO_CODING_AGENT_DIR"]).toBe(agentDir);
    expect(launchEnv["OMO_NATIVE_SURFACE"]).toBe("desktop");

    rpc = connectOmo({
      binary,
      cwd: scratchHome,
      env: launchEnv,
      onEvent() {},
      onExit() {},
    });
    const observed = await rpc.request({ type: "get_state" });
    expect(observed).toEqual({
      home: scratchHome,
      agentDir,
      omo: { memory: { enabled: false }, disabled_skills: ["frontend"] },
      settings: { disabledBuiltinExtensions: ["mcp"] },
    });
  } finally {
    rpc?.close();
    await NodeFSP.rm(scratchHome, { recursive: true, force: true });
  }
});
