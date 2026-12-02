// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { z } from "zod";
import { omoEngineSyncCommand } from "../../../../packages/provider-omo/src/binary.ts";

import { FridayError, hasCode, isObject, object, readJson, updateJson } from "./fridayFiles.ts";
import type { FridayPaths } from "./fridayPaths.ts";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
const scope = z.enum(["global", "project"]);
const text = z.string().trim().min(1).max(8192);
const headers = z.record(name, z.string().max(8192));
const mcpConfig = z.union([
  z.strictObject({
    type: z.literal("stdio").optional(),
    command: text,
    args: z.array(z.string().max(8192)).max(100).optional(),
    cwd: text.optional(),
    env: headers.optional(),
    disabled: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.enum(["http", "sse", "streamable-http"]).optional(),
    url: z.url({ protocol: /^https?$/ }).max(8192),
    headers: headers.optional(),
    disabled: z.boolean().optional(),
  }),
]);
export const mcpTarget = z.strictObject({ scope, projectCwd: text.optional(), name });
export const mcpUpsert = mcpTarget.extend({ config: mcpConfig });

async function exists(path: string, type: "directory" | "file") {
  try {
    const info = await NodeFSP.lstat(path);
    return type === "directory" ? info.isDirectory() : info.isFile();
  } catch (error) {
    if (hasCode(error, "ENOENT")) return false;
    throw error;
  }
}

async function entries(path: string) {
  try {
    return await NodeFSP.readdir(path, { withFileTypes: true });
  } catch (error) {
    if (hasCode(error, "ENOENT")) return [];
    throw error;
  }
}

function publicMcpConfig(value: unknown) {
  const config = object(value);
  const result: Record<string, unknown> = {};
  for (const key of ["type", "disabled"] as const) {
    if (
      key === "type"
        ? ["stdio", "http", "sse", "streamable-http"].includes(String(config[key]))
        : typeof config[key] === "boolean"
    )
      result[key] = config[key];
  }
  if (typeof config["command"] === "string")
    result["command"] = NodePath.basename(config["command"]).split(/\s/, 1)[0];
  if (Array.isArray(config["args"])) result["args"] = config["args"].map(() => "••••");
  if (typeof config["url"] === "string") {
    const url = URL.parse(config["url"]);
    if (url && ["http:", "https:"].includes(url.protocol)) result["url"] = url.origin;
  }
  for (const key of ["env", "headers"] as const) {
    if (isObject(config[key])) {
      result[key] = Object.fromEntries(Object.keys(config[key]).map((field) => [field, "••••"]));
    }
  }
  return result;
}

function servers(config: Record<string, unknown>) {
  if (config["mcpServers"] === undefined) return {};
  if (!isObject(config["mcpServers"]))
    throw new FridayError({ status: 500, detail: "Invalid MCP configuration." });
  return config["mcpServers"];
}

async function skillEntries(directory: string, source: string) {
  const result = [];
  for (const entry of (await entries(directory)).slice(0, 1000)) {
    const path = NodePath.join(directory, entry.name, "SKILL.md");
    if (entry.isDirectory() && (await exists(path, "file"))) {
      result.push({ name: entry.name, path, source });
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

async function projectRoot(path: string | undefined) {
  if (!path || !NodePath.isAbsolute(path) || path.includes("\0"))
    throw new FridayError({ status: 400, detail: "Expected an absolute project path." });
  if (!(await exists(path, "directory")))
    throw new FridayError({ status: 404, detail: "Project directory not found." });
  const root = await NodeFSP.realpath(path);
  if (root === "/" || root === process.env["HOME"])
    throw new FridayError({ status: 400, detail: "Expected a project directory." });
  return root;
}

export function createFridayToolsService(paths: FridayPaths) {
  let syncing = false;
  async function getEngineStatus() {
    const manifest = await readJson(paths.engineManifestPath);
    const binaryPath = paths.engineBinary();
    try {
      const { stdout } = await exec(binaryPath, ["--version"], {
        cwd: paths.homeDir,
        env: paths.engineEnv,
        timeout: 5000,
        killSignal: "SIGKILL",
        maxBuffer: 64 * 1024,
      });
      return {
        binaryPath,
        version: stdout.trim().slice(0, 300),
        available: true,
        syncing,
        manifest,
      };
    } catch (error) {
      if (error instanceof Error)
        return { binaryPath, version: null, available: false, syncing, manifest };
      throw error;
    }
  }

  async function target(input: z.infer<typeof mcpTarget>) {
    return input.scope === "global"
      ? paths.mcpJsonPath
      : NodePath.join(await projectRoot(input.projectCwd), ".mcp.json");
  }

  return {
    async getToolsOverview(projectCwd?: string) {
      const root = projectCwd === undefined ? undefined : await projectRoot(projectCwd);
      const claude = NodePath.join(paths.homeDir, ".claude.json");
      const pluginRegistry = await readJson(
        NodePath.join(paths.homeDir, ".claude", "plugins", "installed_plugins.json"),
      );
      const pluginRoots = new Set([
        NodePath.join(paths.repoRoot, ".friday-runtime", "omo", "plugin", "skills"),
      ]);
      for (const installations of Object.values(object(pluginRegistry["plugins"]))) {
        if (!Array.isArray(installations)) continue;
        for (const installation of installations) {
          const path = object(installation)["installPath"];
          if (typeof path === "string" && NodePath.isAbsolute(path) && pluginRoots.size < 100)
            pluginRoots.add(NodePath.join(path, "skills"));
        }
      }
      const mcpSources = [
        { path: paths.mcpJsonPath, source: "omo", scope: "global" },
        { path: claude, source: "claude", scope: "global" },
        ...(root
          ? [{ path: NodePath.join(root, ".mcp.json"), source: "project", scope: "project" }]
          : []),
      ];
      const [mcp, skills, extensions] = await Promise.all([
        Promise.all(
          mcpSources.map(async ({ path, ...source }) =>
            Object.entries(servers(await readJson(path))).map(([name, config]) => ({
              ...source,
              name,
              config: publicMcpConfig(config),
            })),
          ),
        ),
        Promise.all([
          skillEntries(NodePath.join(paths.omoAgentDir, "skills"), "omo"),
          skillEntries(NodePath.join(paths.homeDir, ".agents", "skills"), "user"),
          ...(root ? [skillEntries(NodePath.join(root, ".agents", "skills"), "project")] : []),
          ...Array.from(pluginRoots, (directory) => skillEntries(directory, "plugin")),
        ]),
        entries(NodePath.join(paths.omoAgentDir, "extensions")),
      ]);
      return {
        mcpServers: mcp.flat(),
        skills: skills.flat(),
        extensions: extensions
          .filter(
            (entry) =>
              !entry.name.startsWith(".") &&
              (entry.isDirectory() || (entry.isFile() && /\.(?:[cm]?js|tsx?)$/.test(entry.name))),
          )
          .map((entry) => ({
            name: entry.name,
            path: NodePath.join(paths.omoAgentDir, "extensions", entry.name),
          })),
      };
    },
    async upsertMcpServer(input: z.infer<typeof mcpUpsert>) {
      const parsed = mcpUpsert.safeParse(input);
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid MCP server configuration." });
      const { name, config, scope } = parsed.data;
      const path = await target(parsed.data);
      await updateJson(path, (current) => ({
        ...current,
        mcpServers: { ...servers(current), [name]: config },
      }));
      return { name, scope, config: publicMcpConfig(config) };
    },
    async deleteMcpServer(input: z.infer<typeof mcpTarget>) {
      const parsed = mcpTarget.safeParse(input);
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid MCP server target." });
      const path = await target(parsed.data);
      await updateJson(path, (current) => {
        const next = { ...servers(current) };
        if (!Object.hasOwn(next, input.name))
          throw new FridayError({ status: 404, detail: "MCP server not found." });
        delete next[input.name];
        return { ...current, mcpServers: next };
      });
      return { ok: true };
    },
    getEngineStatus,
    async runEngineSync(updateUpstream: boolean) {
      if (syncing)
        throw new FridayError({ status: 409, detail: "Engine sync is already running." });
      syncing = true;
      try {
        const command = omoEngineSyncCommand(paths.repoRoot, updateUpstream);
        await exec(command.executable, command.args, {
          cwd: paths.repoRoot,
          env: paths.engineEnv,
          timeout: 180_000,
          maxBuffer: 1024 * 1024,
        });
      } catch (error) {
        if (error instanceof Error)
          throw new FridayError({ status: 500, detail: "Engine sync failed." });
        throw error;
      } finally {
        syncing = false;
      }
      return getEngineStatus();
    },
  };
}
