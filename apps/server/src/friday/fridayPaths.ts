// @effect-diagnostics nodeBuiltinImport:off
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { OMO_REPO_ROOT, resolveOmoBinary } from "../../../../packages/provider-omo/src/binary.ts";

export type FridayAgent = "complex" | "casual";

export function createFridayPaths({
  homeDir = NodeOS.homedir(),
  repoRoot = OMO_REPO_ROOT,
  env = process.env,
  agent = "complex",
}: {
  readonly homeDir?: string;
  readonly repoRoot?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly agent?: FridayAgent;
} = {}) {
  const agentDirs = {
    complex: NodePath.resolve(
      env["OMO_AGENT_DIR"]?.trim() ||
        env["OMO_CODING_AGENT_DIR"]?.trim() ||
        env["SENPI_CODING_AGENT_DIR"]?.trim() ||
        env["PI_CODING_AGENT_DIR"]?.trim() ||
        NodePath.join(homeDir, ".omo", "agent"),
    ),
    casual: NodePath.join(homeDir, ".friday", "agents", "casual"),
  };
  const omoAgentDir = agentDirs[agent];
  const engineEnv: NodeJS.ProcessEnv = {
    ...env,
    HOME: homeDir,
    OMO_CODING_AGENT_DIR: omoAgentDir,
  };
  return {
    homeDir,
    repoRoot,
    env,
    agent,
    omoAgentDir,
    otherAgentMcpJsonPath: NodePath.join(
      agentDirs[agent === "casual" ? "complex" : "casual"],
      "mcp.json",
    ),
    omoConfigPath: NodePath.join(homeDir, ".omo", "omo.json"),
    agentSettingsPath: NodePath.join(omoAgentDir, "settings.json"),
    startupSettingsPaths: [agentDirs.complex, agentDirs.casual].map((dir) =>
      NodePath.join(dir, "settings.json"),
    ),
    omoNpmDir: NodePath.join(omoAgentDir, "npm"),
    authJsonPath: NodePath.join(omoAgentDir, "auth.json"),
    modelsJsonPath: NodePath.join(omoAgentDir, "models.json"),
    mcpJsonPath: NodePath.join(omoAgentDir, "mcp.json"),
    engineManifestPath: NodePath.join(repoRoot, ".friday-runtime", "omo", "engine-manifest.json"),
    memoryStores: {
      omoAgents: NodePath.join(homeDir, ".omo", "memory", "agents"),
      friday: NodePath.join(homeDir, "Library", "Application Support", "Friday", "memory"),
    },
    engineEnv,
    engineBinary: () => resolveOmoBinary({ repoRoot, homeDir, env }),
  };
}

export type FridayPaths = ReturnType<typeof createFridayPaths>;
