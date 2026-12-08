// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";

import { findInstalledOmoBinary } from "./binary.ts";
import {
  DEFAULT_BASE_URL,
  detectOmoAssets,
  downloadToFileVerified,
  fetchText,
  GITHUB_DOWNLOAD_BASE,
  isOmoInstallError,
  METADATA_TIMEOUT_MS,
  OmoInstallError,
  parseExpectedSha256,
  resolveOmoVersion,
  VERSION_PATTERN,
} from "./installerFetch.ts";

export { detectOmoAssets, OmoInstallError, parseExpectedSha256 };

export type OmoInstallPhase = "resolving" | "downloading" | "verifying" | "installing";

export interface OmoInstallProgress {
  readonly phase: OmoInstallPhase;
  readonly message: string;
  readonly version?: string;
  readonly percent?: number;
}

export interface OmoInstallResult {
  readonly binaryPath: string;
  readonly version: string;
  readonly asset: string;
  readonly installedNow: boolean;
}

export function canAutoInstallOmo(
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
): boolean {
  return platform === "linux" || platform === "win32";
}

export function resolveOmoHomeDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
): string {
  const fromEnv =
    platform === "win32" ? env["USERPROFILE"]?.trim() || env["HOME"]?.trim() : env["HOME"]?.trim();
  return fromEnv || NodeOS.homedir();
}

function verifyBinaryRuns(launcher: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      launcher,
      ["--version"],
      { env, timeout: 15_000, maxBuffer: 1024 * 1024 },
      (error, _stdout, stderr) => {
        if (!error) return resolve();
        const detail = stderr.trim() || error.message;
        reject(
          new OmoInstallError({
            code: "verify_failed",
            message: `Installed Friday Engine failed --version: ${detail}`,
            cause: error,
          }),
        );
      },
    );
  });
}

async function replaceAtomically(
  stagedPath: string,
  targetPath: string,
  platform: NodeJS.Platform,
): Promise<void> {
  if (platform !== "win32") {
    await NodeFSP.chmod(stagedPath, 0o755);
    await NodeFSP.rename(stagedPath, targetPath);
    return;
  }
  const backup = `${targetPath}.old.${process.pid}`;
  const hadExisting = NodeFS.existsSync(targetPath);
  if (hadExisting) {
    await NodeFSP.rm(backup, { force: true }).catch(() => undefined);
    await NodeFSP.rename(targetPath, backup);
  }
  try {
    await NodeFSP.rename(stagedPath, targetPath);
    if (hadExisting) await NodeFSP.rm(backup, { force: true }).catch(() => undefined);
  } catch (error) {
    if (hadExisting && !NodeFS.existsSync(targetPath) && NodeFS.existsSync(backup)) {
      await NodeFSP.rename(backup, targetPath).catch(() => undefined);
    }
    throw error;
  }
}

async function writeInstallReceipt(input: {
  readonly homeDir: string;
  readonly channel: string;
  readonly version: string;
  readonly asset: string;
  readonly binPath: string;
}): Promise<void> {
  const dir = NodePath.join(input.homeDir, ".omo");
  await NodeFSP.mkdir(dir, { recursive: true });
  const target = NodePath.join(dir, "install.json");
  const tmp = `${target}.tmp.${process.pid}.${NodeCrypto.randomBytes(4).toString("hex")}`;
  const receipt = {
    schema: 1,
    method: "standalone",
    channel: VERSION_PATTERN.test(input.channel) ? "pinned" : input.channel,
    version: input.version,
    asset: input.asset,
    binPath: input.binPath,
    profileEdits: [],
    installedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
  await NodeFSP.writeFile(tmp, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  await NodeFSP.rename(tmp, target);
}

interface InFlightInstall {
  promise: Promise<OmoInstallResult>;
  readonly listeners: Set<(progress: OmoInstallProgress) => void>;
  latest?: OmoInstallProgress;
}

const inFlightInstalls = new Map<string, InFlightInstall>();

async function fetchSumsText(
  fetchFn: typeof fetch,
  urls: readonly string[],
  signal?: AbortSignal,
): Promise<string> {
  for (const url of urls) {
    const text = await fetchText(fetchFn, url, METADATA_TIMEOUT_MS, signal).catch(() => "");
    if (text) return text;
  }
  return "";
}

export async function ensureOmoBinaryInstalled({
  env = process.env,
  homeDir = resolveOmoHomeDir(env),
  repoRoot,
  platform = HostProcess.Platform.defaultValue(),
  arch = HostProcess.Architecture.defaultValue(),
  fetchFn = fetch,
  verify = verifyBinaryRuns,
  onProgress,
  signal,
}: {
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly repoRoot?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly fetchFn?: typeof fetch;
  readonly verify?: (launcher: string, env: NodeJS.ProcessEnv) => Promise<void>;
  readonly onProgress?: (progress: OmoInstallProgress) => void;
  readonly signal?: AbortSignal;
} = {}): Promise<OmoInstallResult> {
  const existing = findInstalledOmoBinary({
    ...(repoRoot !== undefined ? { repoRoot } : {}),
    homeDir,
    env,
    platform,
  });
  if (existing) return { binaryPath: existing, version: "", asset: "", installedNow: false };
  if (!canAutoInstallOmo(platform)) {
    throw new OmoInstallError({
      code: "not_installed",
      message: "Friday Engine (omo) is not installed.",
    });
  }

  const installDir = env["OMO_INSTALL_DIR"]?.trim() || NodePath.join(homeDir, ".local", "bin");
  const launcher = NodePath.join(installDir, platform === "win32" ? "omo.exe" : "omo");
  const key = NodePath.resolve(launcher);
  const active = inFlightInstalls.get(key);
  if (active) {
    if (onProgress) {
      active.listeners.add(onProgress);
      if (active.latest) onProgress(active.latest);
    }
    try {
      return await active.promise;
    } finally {
      if (onProgress) active.listeners.delete(onProgress);
    }
  }

  const listeners = new Set<(progress: OmoInstallProgress) => void>();
  if (onProgress) listeners.add(onProgress);
  const tracked: InFlightInstall = {
    listeners,
    promise: Promise.resolve({ binaryPath: launcher, version: "", asset: "", installedNow: false }),
  };
  const emit = (progress: OmoInstallProgress) => {
    tracked.latest = progress;
    for (const listener of tracked.listeners) listener(progress);
  };

  tracked.promise = (async (): Promise<OmoInstallResult> => {
    const customBase = env["OMO_INSTALL_BASE_URL"]?.trim();
    const baseUrl = (customBase || DEFAULT_BASE_URL).replace(/\/+$/, "");
    const usePublicFallbacks = !customBase;
    const channel = env["OMO_INSTALL_CHANNEL"]?.trim() || "latest";
    const assets = detectOmoAssets({ platform, arch });

    emit({ phase: "resolving", message: "Installing Friday Engine (OmO)…" });
    const version = await resolveOmoVersion({
      fetchFn,
      baseUrl,
      channel,
      usePublicFallbacks,
      ...(signal ? { signal } : {}),
    });

    const sumsText = await fetchSumsText(
      fetchFn,
      [
        `${baseUrl}/v/${version}/SHA256SUMS`,
        ...(usePublicFallbacks ? [`${GITHUB_DOWNLOAD_BASE}/v${version}/SHA256SUMS`] : []),
      ],
      signal,
    );
    if (!sumsText) {
      throw new OmoInstallError({
        code: "checksums_unavailable",
        message: `Could not download SHA256SUMS for OmO ${version}.`,
      });
    }

    await NodeFSP.mkdir(installDir, { recursive: true });
    let lastError: unknown;
    for (const asset of assets) {
      const expected = parseExpectedSha256(sumsText, asset);
      if (!expected) {
        lastError = new OmoInstallError({
          code: "missing_checksum",
          message: `SHA256SUMS for OmO ${version} has no entry for ${asset}.`,
        });
        continue;
      }
      const staged = `${launcher}.new.${process.pid}.${NodeCrypto.randomBytes(4).toString("hex")}`;
      emit({
        phase: "downloading",
        version,
        percent: 0,
        message: `Downloading Friday Engine ${version}…`,
      });
      try {
        await downloadToFileVerified({
          fetchFn,
          urls: [
            `${baseUrl}/v/${version}/${asset}`,
            ...(usePublicFallbacks ? [`${GITHUB_DOWNLOAD_BASE}/v${version}/${asset}`] : []),
          ],
          destPath: staged,
          expectedSha256: expected,
          onProgress: (percent) => {
            emit({
              phase: "downloading",
              version,
              ...(percent !== undefined ? { percent } : {}),
              message:
                percent !== undefined
                  ? `Downloading Friday Engine ${version} (${percent}%)…`
                  : `Downloading Friday Engine ${version}…`,
            });
          },
          ...(signal ? { signal } : {}),
        });
        emit({ phase: "installing", version, message: `Installing Friday Engine ${version}…` });
        await replaceAtomically(staged, launcher, platform);
        emit({ phase: "verifying", version, message: `Verifying Friday Engine ${version}…` });
        await verify(launcher, {
          ...env,
          HOME: homeDir,
          ...(platform === "win32" ? { USERPROFILE: homeDir } : {}),
        });
        await writeInstallReceipt({ homeDir, channel, version, asset, binPath: launcher });
        return { binaryPath: launcher, version, asset, installedNow: true };
      } catch (error) {
        await NodeFSP.rm(staged, { force: true }).catch(() => undefined);
        if (isOmoInstallError(error) && error.code === "checksum_mismatch") throw error;
        lastError = error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new OmoInstallError({
          code: "install_failed",
          message: `Could not install Friday Engine: ${String(lastError)}`,
        });
  })();

  inFlightInstalls.set(key, tracked);
  try {
    return await tracked.promise;
  } finally {
    inFlightInstalls.delete(key);
  }
}
