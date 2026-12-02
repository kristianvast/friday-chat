// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const OMO_REPO_ROOT = NodeURL.fileURLToPath(new URL("../../../", import.meta.url));

export function withOmoAgentDirectory(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const override = env["OMO_AGENT_DIR"]?.trim();
  return override ? { ...env, OMO_CODING_AGENT_DIR: override } : env;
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
  for (const path of [
    NodePath.join(repoRoot, ".friday-runtime", "omo", "bin", "friday-omo"),
    NodePath.join(homeDir, ".local", "bin", "omo"),
  ]) {
    if (executable(path) !== undefined) return path;
  }
  const runtime = NodePath.join(homeDir, ".omo", "binary-runtime");
  try {
    const candidates = NodeFS.readdirSync(runtime).flatMap((name) => {
      const path = NodePath.join(runtime, name, "omo");
      const mtime = executable(path);
      return mtime === undefined ? [] : [{ path, mtime }];
    });
    candidates.sort(
      (a, b) => b.mtime - a.mtime || b.path.localeCompare(a.path, undefined, { numeric: true }),
    );
    return candidates[0]?.path ?? "omo";
  } catch (error) {
    if (error instanceof Error && "code" in error) return "omo";
    throw error;
  }
}
