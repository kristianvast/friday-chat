import * as Option from "effect/Option";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Electron reads these paths before the Effect runtime starts.
import * as NodeFS from "node:fs";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(t3Home: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(t3Home)) {
    return Option.none();
  }
  const trimmed = t3Home.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.t3Home), () => {
    const baseDir = input.joinPath(input.homeDirectory, ".friday-agents");
    const legacyBaseDir = input.joinPath(input.homeDirectory, ".friday-complex");
    if (!NodeFS.existsSync(baseDir) && NodeFS.existsSync(legacyBaseDir)) {
      NodeFS.renameSync(legacyBaseDir, baseDir);
    }
    return baseDir;
  });
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.t3Home));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
