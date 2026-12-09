// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { FRIDAY_CORE_NOTE, fridayCorePath } from "./agentFolders.ts";

export const OMO_REPO_ROOT = NodeURL.fileURLToPath(new URL("../../../", import.meta.url));

const OMO_PLAIN_ENV = "FRIDAY_ENGINE_PLAIN";

export function withOmoAgentDirectory(
  env: NodeJS.ProcessEnv,
  config: { readonly agentFolder: string; readonly plain: boolean } = {
    agentFolder: "",
    plain: false,
  },
  homeDir = NodeOS.homedir(),
): NodeJS.ProcessEnv {
  const folder = config.agentFolder || env["OMO_AGENT_DIR"]?.trim();
  return {
    ...env,
    ...(folder ? { OMO_CODING_AGENT_DIR: folder.replace(/^~(?=[/\\]|$)/, homeDir) } : {}),
    ...(config.plain ? { [OMO_PLAIN_ENV]: "1" } : {}),
  };
}

function installedPackageFolders(folder: string): string[] {
  let settings: unknown;
  try {
    settings = JSON.parse(NodeFS.readFileSync(NodePath.join(folder, "settings.json"), "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && "code" in error)) return [];
    throw error;
  }
  const packages =
    typeof settings === "object" && settings !== null && "packages" in settings
      ? settings.packages
      : [];
  return (Array.isArray(packages) ? packages : []).flatMap((entry: unknown) => {
    const source =
      typeof entry === "object" && entry !== null && "source" in entry ? entry.source : entry;
    if (typeof source !== "string" || /^(?:git|https?):/.test(source)) return [];
    if (!source.startsWith("npm:")) return [NodePath.resolve(folder, source)];
    const spec = source.slice("npm:".length);
    const version = spec.lastIndexOf("@");
    const name = version > 0 ? spec.slice(0, version) : spec;
    return [NodePath.join(folder, "npm", "node_modules", name)];
  });
}

const PROJECT_MEMORY_FILES = ["human.md", "agreements.md", "boundaries.md", "self-aware.md"];
const PROJECT_MEMORY_NOTE =
  "The sections that follow are read-only memory about the person you work with, kept by Complex. You cannot change them.";

/**
 * omo keeps a project's memory under `<name>-<first 8 hex of sha256(path)>`. Its memory plugin
 * writes it into Complex's prompt; a plain engine has no plugin, so the files are appended.
 */
function projectMemoryArgs(cwd: string, homeDir: string): string[] {
  const agents = NodePath.join(homeDir, ".omo", "memory", "agents");
  if (!NodeFS.existsSync(agents)) return [];
  const suffix = `-${NodeCrypto.createHash("sha256").update(cwd).digest("hex").slice(0, 8)}`;
  const project = NodeFS.readdirSync(agents).find((name) => name.endsWith(suffix));
  if (!project) return [];
  const files = PROJECT_MEMORY_FILES.map((name) =>
    NodePath.join(agents, project, "repo", "system", name),
  ).filter((path) => NodeFS.existsSync(path));
  if (files.length === 0) return [];
  return [PROJECT_MEMORY_NOTE, ...files].flatMap((value) => ["--append-system-prompt", value]);
}

function fridayCoreArgs(env: NodeJS.ProcessEnv, homeDir: string): string[] {
  const path = fridayCorePath(homeDir, env);
  if (!NodeFS.existsSync(path) || NodeFS.statSync(path).size === 0) return [];
  return [FRIDAY_CORE_NOTE, path].flatMap((value) => ["--append-system-prompt", value]);
}

/**
 * A plain engine skips extension discovery, so the agent folder's own extensions and installed
 * packages are named. Its SYSTEM.md is passed explicitly: only then do the engine's per-model
 * prompts step aside. That flag also drops the project's AGENTS.md, so it is appended by path,
 * followed by the project's memory and Friday's card about the user.
 */
export function plainEngineArgs(
  env: NodeJS.ProcessEnv,
  cwd: string,
  homeDir = NodeOS.homedir(),
): string[] {
  if (env[OMO_PLAIN_ENV] !== "1") return [];
  const folder = env["OMO_CODING_AGENT_DIR"];
  if (!folder) return ["--no-extensions"];
  const systemPrompt = NodePath.join(folder, "SYSTEM.md");
  const projectRules = NodePath.join(cwd, "AGENTS.md");
  const extensions = NodePath.join(folder, "extensions");
  return [
    "--no-extensions",
    ...(NodeFS.existsSync(systemPrompt)
      ? [
          "--system-prompt",
          systemPrompt,
          ...(NodeFS.existsSync(projectRules) ? ["--append-system-prompt", projectRules] : []),
          ...projectMemoryArgs(cwd, homeDir),
          ...fridayCoreArgs(env, homeDir),
        ]
      : []),
    ...[
      ...(NodeFS.existsSync(extensions)
        ? NodeFS.readdirSync(extensions).flatMap((name) =>
            name.startsWith(".") ? [] : [NodePath.join(extensions, name)],
          )
        : []),
      ...installedPackageFolders(folder),
    ].flatMap((path) => ["--extension", path]),
  ];
}

export function omoEngineSyncCommand(repoRoot: string, updateUpstream: boolean) {
  const script = NodePath.join(repoRoot, "scripts", "sync-engine.ts");
  return {
    executable: "bun",
    args: [script, ...(updateUpstream ? ["--update-upstream"] : [])],
    lockKey: script,
  };
}

export function hasOmoEngineSyncScript(repoRoot: string): boolean {
  try {
    return NodeFS.statSync(omoEngineSyncCommand(repoRoot, false).lockKey).isFile();
  } catch (error) {
    if (error instanceof Error && "code" in error) return false;
    throw error;
  }
}

function omoExeName(platform: NodeJS.Platform): string {
  return platform === "win32" ? "omo.exe" : "omo";
}

function bundledOmoName(platform: NodeJS.Platform): string {
  return platform === "win32" ? "friday-omo.exe" : "friday-omo";
}

export function isDefaultOmoBinaryPath(binaryPath: string): boolean {
  const trimmed = binaryPath.trim().toLowerCase();
  return trimmed === "" || trimmed === "omo" || trimmed === "omo.exe";
}

function executable(
  path: string,
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
): number | undefined {
  try {
    if (platform !== "win32") NodeFS.accessSync(path, NodeFS.constants.X_OK);
    const stat = NodeFS.statSync(path);
    return stat.isFile() ? stat.mtimeMs : undefined;
  } catch (error) {
    if (error instanceof Error && "code" in error) return undefined;
    throw error;
  }
}

export function isProvisionedOmoBinary(candidate: string, homeDir = NodeOS.homedir()): boolean {
  const runtimeRoot = NodePath.resolve(homeDir, ".omo", "binary-runtime");
  const resolved = NodePath.resolve(candidate);
  return resolved === runtimeRoot || resolved.startsWith(`${runtimeRoot}${NodePath.sep}`);
}

function installedReceiptBinary(
  homeDir: string,
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
): string | undefined {
  try {
    const raw: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(homeDir, ".omo", "install.json"), "utf8"),
    );
    const binPath =
      typeof raw === "object" && raw !== null && "binPath" in raw && typeof raw.binPath === "string"
        ? raw.binPath.trim()
        : "";
    if (!binPath || isProvisionedOmoBinary(binPath, homeDir)) return undefined;
    return executable(binPath, platform) !== undefined ? binPath : undefined;
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && "code" in error)) {
      return undefined;
    }
    throw error;
  }
}

function localOmoCandidates(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string[] {
  const exe = omoExeName(platform);
  const candidates = [NodePath.join(homeDir, ".local", "bin", exe)];
  if (platform === "win32") {
    const localAppData = env["LOCALAPPDATA"]?.trim() || NodePath.join(homeDir, "AppData", "Local");
    candidates.push(NodePath.join(localAppData, "Programs", "omo", exe));
  }
  return candidates;
}

function findOnPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | undefined {
  const rawPath = env["PATH"] ?? env["Path"] ?? "";
  if (!rawPath) return undefined;
  const delimiter = platform === "win32" ? ";" : ":";
  const names = platform === "win32" ? ["omo.exe", "omo.cmd", "omo.bat"] : ["omo"];
  for (const entry of rawPath.split(delimiter)) {
    const dir = entry.trim().replace(/^"|"$/g, "");
    if (!dir) continue;
    for (const name of names) {
      const candidate = NodePath.join(dir, name);
      if (executable(candidate, platform) !== undefined) return candidate;
    }
  }
  return undefined;
}

/**
 * `omo update` refuses to run from the provisioned copy under `~/.omo/binary-runtime/`
 * (`provisioned_copy`). Always target the installed launcher instead.
 */
export function resolveOmoUpdateBinary({
  homeDir = NodeOS.homedir(),
  env = process.env,
  platform = HostProcess.Platform.defaultValue(),
}: {
  readonly homeDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
} = {}): string {
  const override = env["FRIDAY_OMO_BIN"]?.trim();
  if (override && !isProvisionedOmoBinary(override, homeDir)) return override;
  const fromReceipt = installedReceiptBinary(homeDir, platform);
  if (fromReceipt) return fromReceipt;
  for (const candidate of localOmoCandidates(homeDir, env, platform)) {
    if (executable(candidate, platform) !== undefined) return candidate;
  }
  return "omo";
}

export function findInstalledOmoBinary({
  repoRoot = OMO_REPO_ROOT,
  homeDir = NodeOS.homedir(),
  env = process.env,
  platform = HostProcess.Platform.defaultValue(),
}: {
  readonly repoRoot?: string;
  readonly homeDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
} = {}): string | undefined {
  const override = env["FRIDAY_OMO_BIN"]?.trim();
  if (override) return override;
  const bundled = NodePath.join(
    repoRoot,
    ".friday-runtime",
    "omo",
    "bin",
    bundledOmoName(platform),
  );
  if (executable(bundled, platform) !== undefined) return bundled;
  // The provisioned runtime comes before ~/.local/bin/omo: omo's PTY layer reads the package.json
  // beside the executable, and without it every bash, grep and monitor tool call fails. omo writes
  // .provisioned last, so a runtime still being unpacked by an update is skipped.
  const exe = omoExeName(platform);
  const runtime = NodePath.join(homeDir, ".omo", "binary-runtime");
  try {
    const candidates = NodeFS.readdirSync(runtime).flatMap((name) => {
      const path = NodePath.join(runtime, name, exe);
      const mtime = executable(path, platform);
      if (mtime === undefined || !NodeFS.existsSync(NodePath.join(runtime, name, ".provisioned"))) {
        return [];
      }
      return [{ path, mtime }];
    });
    candidates.sort(
      (a, b) => b.mtime - a.mtime || b.path.localeCompare(a.path, undefined, { numeric: true }),
    );
    if (candidates[0]) return candidates[0].path;
  } catch (error) {
    if (!(error instanceof Error && "code" in error)) throw error;
  }
  const fromReceipt = installedReceiptBinary(homeDir, platform);
  if (fromReceipt) return fromReceipt;
  for (const candidate of localOmoCandidates(homeDir, env, platform)) {
    if (executable(candidate, platform) !== undefined) return candidate;
  }
  return findOnPath(env, platform);
}

export function resolveOmoBinary({
  repoRoot = OMO_REPO_ROOT,
  homeDir = NodeOS.homedir(),
  env = process.env,
  platform = HostProcess.Platform.defaultValue(),
}: {
  readonly repoRoot?: string;
  readonly homeDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
} = {}): string {
  return findInstalledOmoBinary({ repoRoot, homeDir, env, platform }) ?? "omo";
}
