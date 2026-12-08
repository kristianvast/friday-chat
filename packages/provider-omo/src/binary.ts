// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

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
    ...(folder ? { OMO_CODING_AGENT_DIR: folder.replace(/^~(?=\/|$)/, homeDir) } : {}),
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

/**
 * A plain engine skips extension discovery, so the agent folder's own extensions and installed
 * packages are named. Its SYSTEM.md is passed explicitly: only then do the engine's per-model
 * prompts step aside.
 */
export function plainEngineArgs(env: NodeJS.ProcessEnv): string[] {
  if (env[OMO_PLAIN_ENV] !== "1") return [];
  const folder = env["OMO_CODING_AGENT_DIR"];
  if (!folder) return ["--no-extensions"];
  const systemPrompt = NodePath.join(folder, "SYSTEM.md");
  const extensions = NodePath.join(folder, "extensions");
  return [
    "--no-extensions",
    ...(NodeFS.existsSync(systemPrompt) ? ["--system-prompt", systemPrompt] : []),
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

function executable(path: string): number | undefined {
  try {
    NodeFS.accessSync(path, NodeFS.constants.X_OK);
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

function installedReceiptBinary(homeDir: string): string | undefined {
  try {
    const raw: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(homeDir, ".omo", "install.json"), "utf8"),
    );
    const binPath =
      typeof raw === "object" && raw !== null && "binPath" in raw && typeof raw.binPath === "string"
        ? raw.binPath.trim()
        : "";
    if (!binPath || isProvisionedOmoBinary(binPath, homeDir)) return undefined;
    return executable(binPath) !== undefined ? binPath : undefined;
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && "code" in error)) {
      return undefined;
    }
    throw error;
  }
}

/**
 * `omo update` refuses to run from the provisioned copy under `~/.omo/binary-runtime/`
 * (`provisioned_copy`). Always target the installed launcher instead.
 */
export function resolveOmoUpdateBinary({
  homeDir = NodeOS.homedir(),
  env = process.env,
}: {
  readonly homeDir?: string;
  readonly env?: NodeJS.ProcessEnv;
} = {}): string {
  const override = env["FRIDAY_OMO_BIN"]?.trim();
  if (override && !isProvisionedOmoBinary(override, homeDir)) return override;
  const fromReceipt = installedReceiptBinary(homeDir);
  if (fromReceipt) return fromReceipt;
  const local = NodePath.join(homeDir, ".local", "bin", "omo");
  if (executable(local) !== undefined) return local;
  return "omo";
}

export function resolveOmoBinary({
  repoRoot = OMO_REPO_ROOT,
  homeDir = NodeOS.homedir(),
  env = process.env,
}: {
  readonly repoRoot?: string;
  readonly homeDir?: string;
  readonly env?: NodeJS.ProcessEnv;
} = {}): string {
  const override = env["FRIDAY_OMO_BIN"]?.trim();
  if (override) return override;
  const bundled = NodePath.join(repoRoot, ".friday-runtime", "omo", "bin", "friday-omo");
  if (executable(bundled) !== undefined) return bundled;
  // The provisioned runtime comes before ~/.local/bin/omo: omo's PTY layer reads the package.json
  // beside the executable, and without it every bash, grep and monitor tool call fails. omo writes
  // .provisioned last, so a runtime still being unpacked by an update is skipped.
  const local = NodePath.join(homeDir, ".local", "bin", "omo");
  const fallback = executable(local) === undefined ? "omo" : local;
  const runtime = NodePath.join(homeDir, ".omo", "binary-runtime");
  try {
    const candidates = NodeFS.readdirSync(runtime).flatMap((name) => {
      const path = NodePath.join(runtime, name, "omo");
      const mtime = executable(path);
      if (mtime === undefined || !NodeFS.existsSync(NodePath.join(runtime, name, ".provisioned"))) {
        return [];
      }
      return [{ path, mtime }];
    });
    candidates.sort(
      (a, b) => b.mtime - a.mtime || b.path.localeCompare(a.path, undefined, { numeric: true }),
    );
    return candidates[0]?.path ?? fallback;
  } catch (error) {
    if (error instanceof Error && "code" in error) return fallback;
    throw error;
  }
}
