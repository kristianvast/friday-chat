// @effect-diagnostics nodeBuiltinImport:off
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { OMO_REPO_ROOT, resolveOmoBinary } from "../../../../packages/provider-omo/src/binary.ts";

export type FridayAgent = "complex" | "casual";

export function defaultFridayHomeDir({
  homeDir = NodeOS.homedir(),
  env = process.env,
  platform = HostProcess.Platform.defaultValue(),
}: {
  readonly homeDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
} = {}): string {
  const override = env["FRIDAY_HOME"]?.trim();
  if (override) return override;
  if (platform === "darwin") {
    return NodePath.join(homeDir, "Library", "Application Support", "Friday");
  }
  if (platform === "win32") {
    const appData = env["APPDATA"]?.trim() || NodePath.join(homeDir, "AppData", "Roaming");
    return NodePath.join(appData, "Friday");
  }
  const xdgData = env["XDG_DATA_HOME"]?.trim() || NodePath.join(homeDir, ".local", "share");
  return NodePath.join(xdgData, "Friday");
}

export function createFridayPaths({
  homeDir = NodeOS.homedir(),
  repoRoot = OMO_REPO_ROOT,
  env = process.env,
  agent = "complex",
  platform = HostProcess.Platform.defaultValue(),
}: {
  readonly homeDir?: string;
  readonly repoRoot?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly agent?: FridayAgent;
  readonly platform?: NodeJS.Platform;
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
    ...(platform === "win32" ? { USERPROFILE: homeDir } : {}),
    OMO_CODING_AGENT_DIR: omoAgentDir,
  };
  const fridayHome = defaultFridayHomeDir({ homeDir, env, platform });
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
    laneDefaultsPath: NodePath.join(homeDir, ".friday", "agents", "lane-defaults.json"),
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
      friday: NodePath.join(fridayHome, "memory"),
    },
    engineEnv,
    engineBinary: () => resolveOmoBinary({ repoRoot, homeDir, env, platform }),
  };
}

export type FridayPaths = ReturnType<typeof createFridayPaths>;
