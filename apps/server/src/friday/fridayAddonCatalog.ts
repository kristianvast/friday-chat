// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { hasCode, readJson } from "./fridayFiles.ts";
import type { FridayPaths } from "./fridayPaths.ts";

export interface AddonDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly group: "omo" | "engine";
  readonly configKey: string;
}

export const OMO_ADDON_DEFINITIONS = [
  {
    id: "memory",
    name: "OmO Memory",
    description: "Persistent MemFS memory, recall, reflection, dream passes, and people cards.",
    group: "omo",
    configKey: "omo.json: memory.enabled",
  },
  {
    id: "computer",
    name: "Computer Use",
    description: "Desktop screenshots, accessibility inspection, and native mouse/keyboard input.",
    group: "omo",
    configKey: "omo.json: computer.enabled",
  },
  {
    id: "formatOnMutation",
    name: "Auto-Format on Edit",
    description: "Runs the repository's detected formatter after file writes and patches.",
    group: "omo",
    configKey: "omo.json: formatOnMutation.mode",
  },
  {
    id: "telemetry",
    name: "OmO Telemetry",
    description: "Collects OmO Native session diagnostics and crash recovery telemetry.",
    group: "omo",
    configKey: "omo.json: telemetry.enabled",
  },
] as const satisfies readonly AddonDefinition[];

export const ENGINE_BUILTIN_ADDON_DEFINITIONS = [
  {
    id: "mcp",
    name: "MCP Client",
    description: "Connects configured Model Context Protocol servers and exposes tool search.",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "codemode",
    name: "Eval Code Kernel",
    description: "Persistent JavaScript and Python eval runtime for scripted tool workflows.",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "websearch",
    name: "Web Search",
    description: "Built-in web search command and server-side lookup tool.",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "look-at",
    name: "Look At",
    description: "Built-in media and file inspection command (/lookat).",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "ask-user",
    name: "Interactive Questions",
    description: "Structured question prompts and /answer flow between the agent and user.",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "goal",
    name: "Goal Tracking",
    description: "Persistent multi-turn goal state and completion checks (/goal).",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "rules",
    name: "Workspace Rules",
    description: "Loads project rule files and exposes /rules and /reload-rules.",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "loop",
    name: "Loop Runner",
    description: "Repeating prompt loop command (/loop).",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "hooks",
    name: "Lifecycle Hooks",
    description: "Built-in hook inspection and management command (/hooks).",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "btw",
    name: "Side Questions (/btw)",
    description: "Quick side-question overlay without disrupting the active thread.",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
  {
    id: "ttsr",
    name: "Stream Rules (/ttsr)",
    description: "Time-traveling stream rule checks during agent output.",
    group: "engine",
    configKey: "settings.json: disabledBuiltinExtensions",
  },
] as const satisfies readonly AddonDefinition[];

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await NodeFSP.access(filePath);
    return true;
  } catch (error) {
    if (hasCode(error, "ENOENT")) return false;
    throw error;
  }
}

async function resolvePluginRoot(paths: FridayPaths): Promise<string | undefined> {
  const manifest = await readJson(paths.engineManifestPath);
  const install = await readJson(NodePath.join(paths.homeDir, ".omo", "install.json"));
  const runtimeDir = NodePath.join(paths.homeDir, ".omo", "binary-runtime");
  let latestRuntimePlugin: string | undefined;
  try {
    const versions = (await NodeFSP.readdir(runtimeDir)).sort((a, b) =>
      b.localeCompare(a, undefined, { numeric: true }),
    );
    if (versions[0]) latestRuntimePlugin = NodePath.join(runtimeDir, versions[0], "plugin");
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
  }
  const candidates = [
    paths.env["OMO_PLUGIN_ROOT"],
    manifest["pluginDir"],
    NodePath.join(NodePath.dirname(paths.engineBinary()), "plugin"),
    typeof install["version"] === "string" && /^\d+\.\d+\.\d+$/.test(install["version"])
      ? NodePath.join(runtimeDir, install["version"], "plugin")
      : undefined,
    latestRuntimePlugin,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !NodePath.isAbsolute(candidate)) continue;
    if (await fileExists(NodePath.join(candidate, "skills"))) return candidate;
  }
  return undefined;
}

async function listSkillsInDir(
  directory: string,
): Promise<readonly { name: string; path: string }[]> {
  let entries;
  try {
    entries = await NodeFSP.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (hasCode(error, "ENOENT")) return [];
    throw error;
  }
  const skills: { name: string; path: string }[] = [];
  for (const entry of entries.slice(0, 1000)) {
    if (!entry.isDirectory()) continue;
    const skillPath = NodePath.join(directory, entry.name, "SKILL.md");
    if (await fileExists(skillPath)) skills.push({ name: entry.name, path: skillPath });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listBundledSkills(paths: FridayPaths) {
  const pluginRoot = await resolvePluginRoot(paths);
  if (!pluginRoot) return [];
  const [bundled, conditional] = await Promise.all([
    listSkillsInDir(NodePath.join(pluginRoot, "skills")),
    listSkillsInDir(NodePath.join(pluginRoot, "skills-conditional")),
  ]);
  const seen = new Set<string>();
  const combined: { name: string; path: string; source: "bundled" }[] = [];
  for (const entry of [...bundled, ...conditional]) {
    if (seen.has(entry.name)) continue;
    seen.add(entry.name);
    combined.push({ ...entry, source: "bundled" });
  }
  return combined.sort((a, b) => a.name.localeCompare(b.name));
}
