// @effect-diagnostics nodeBuiltinImport:off
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { OMO_REPO_ROOT, resolveOmoBinary } from "../../../../packages/provider-omo/src/binary.ts";

export function createFridayPaths({
  homeDir = NodeOS.homedir(),
  repoRoot = OMO_REPO_ROOT,
  env = process.env,
}: {
  readonly homeDir?: string;
  readonly repoRoot?: string;
  readonly env?: NodeJS.ProcessEnv;
} = {}) {
  const omoAgentDir = NodePath.resolve(
    env["OMO_AGENT_DIR"]?.trim() ||
      env["OMO_CODING_AGENT_DIR"]?.trim() ||
      env["SENPI_CODING_AGENT_DIR"]?.trim() ||
      env["PI_CODING_AGENT_DIR"]?.trim() ||
      NodePath.join(homeDir, ".omo", "agent"),
  );
  const engineEnv: NodeJS.ProcessEnv = {
    ...env,
    HOME: homeDir,
    OMO_CODING_AGENT_DIR: omoAgentDir,
  };
  return {
    homeDir,
    repoRoot,
    env,
    omoAgentDir,
    omoConfigPath: NodePath.join(homeDir, ".omo", "omo.json"),
    agentSettingsPath: NodePath.join(omoAgentDir, "settings.json"),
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
