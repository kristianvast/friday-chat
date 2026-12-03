// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";

import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import {
  nonEmptyText,
  projectConfigProviders,
  projectUsageList,
  type CodexBarConfigProvider,
  type CodexBarOverview,
  type CodexBarProviderUsage,
} from "./fridayCodexBarProjection.ts";
import { FridayError, hasCode, readJson } from "./fridayFiles.ts";
import type { FridayPaths } from "./fridayPaths.ts";

const USAGE_TIMEOUT_MS = 30_000;
const USAGE_MAX_BUFFER = 8 * 1024 * 1024;
const CACHE_TTL_MS = 30_000;
const DEFAULT_FALLBACK_PATHS = ["/opt/homebrew/bin/codexbar", "/usr/local/bin/codexbar"] as const;

export type {
  CodexBarConfigProvider,
  CodexBarOverview,
  CodexBarProviderUsage,
  CodexBarRateWindow,
} from "./fridayCodexBarProjection.ts";

function isExecutableFile(candidate: string): boolean {
  try {
    NodeFS.accessSync(candidate, NodeFS.constants.X_OK);
    return NodeFS.statSync(candidate).isFile();
  } catch (error) {
    if (error instanceof Error && "code" in error) return false;
    throw error;
  }
}

function resolveCodexBarBinary(
  env: NodeJS.ProcessEnv,
  fallbackPaths: readonly string[] = DEFAULT_FALLBACK_PATHS,
): string | null {
  const rawPath = env["PATH"] ?? "";
  const candidates = [
    ...rawPath
      .split(NodePath.delimiter)
      .filter((entry) => entry.length > 0)
      .map((dir) => NodePath.join(dir, "codexbar")),
    ...fallbackPaths,
  ];
  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

async function readCodexBarConfig(configPath: string): Promise<{
  readonly configExists: boolean;
  readonly providers: readonly CodexBarConfigProvider[];
}> {
  let raw: Record<string, unknown>;
  try {
    raw = await readJson(configPath);
  } catch (error) {
    if (hasCode(error, "ENOENT")) return { configExists: false, providers: [] };
    throw error;
  }
  const configExists = Object.keys(raw).length > 0 || NodeFS.existsSync(configPath);
  return { configExists, providers: projectConfigProviders(raw) };
}

function runCodexBarUsage(
  binaryPath: string,
  env: NodeJS.ProcessEnv,
): Promise<{
  readonly usage: readonly CodexBarProviderUsage[];
  readonly usageError: string | null;
}> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      binaryPath,
      ["usage", "--format", "json"],
      { env, timeout: USAGE_TIMEOUT_MS, maxBuffer: USAGE_MAX_BUFFER },
      (error, stdout, stderr) => {
        if (error) {
          const timedOut = "killed" in error && error.killed === true && error.signal === "SIGTERM";
          const detail = timedOut
            ? "CodexBar usage check timed out after 30 seconds."
            : (nonEmptyText(stderr) ?? "CodexBar usage command failed.");
          resolve({ usage: [], usageError: detail });
          return;
        }
        const trimmed = stdout.trim();
        if (!trimmed) {
          resolve({ usage: [], usageError: null });
          return;
        }
        try {
          const parsed: unknown = JSON.parse(trimmed);
          resolve({ usage: projectUsageList(parsed), usageError: null });
        } catch (parseError) {
          if (parseError instanceof SyntaxError) {
            resolve({ usage: [], usageError: "CodexBar returned invalid JSON output." });
            return;
          }
          throw parseError;
        }
      },
    );
  });
}

export function createFridayCodexBarService(
  paths: FridayPaths,
  options?: { readonly fallbackPaths?: readonly string[] },
) {
  const configPath = NodePath.join(paths.homeDir, ".config", "codexbar", "config.json");
  let cached: { readonly expires: number; readonly data: CodexBarOverview } | undefined;
  let pending: Promise<CodexBarOverview> | undefined;

  async function load(): Promise<CodexBarOverview> {
    const [{ configExists, providers }, binaryPath] = await Promise.all([
      readCodexBarConfig(configPath),
      Promise.resolve(resolveCodexBarBinary(paths.env, options?.fallbackPaths)),
    ]);
    const fetchedAt = DateTime.formatIso(Effect.runSync(DateTime.now));
    if (!binaryPath) {
      return {
        installed: false,
        binaryPath: null,
        configPath,
        configExists,
        providers,
        usage: [],
        usageError: "CodexBar CLI is not installed or not found on PATH.",
        fetchedAt,
      };
    }
    const { usage, usageError } = await runCodexBarUsage(binaryPath, paths.env);
    return {
      installed: true,
      binaryPath,
      configPath,
      configExists,
      providers,
      usage,
      usageError,
      fetchedAt,
    };
  }

  return {
    getCodexBarOverview(forceRefresh = false): Promise<CodexBarOverview> {
      if (pending) return pending;
      if (!forceRefresh && cached && cached.expires > performance.now()) {
        return Promise.resolve(cached.data);
      }
      pending = load()
        .then((data) => {
          cached = { data, expires: performance.now() + CACHE_TTL_MS };
          return data;
        })
        .finally(() => {
          pending = undefined;
        });
      return pending;
    },
    openCodexBar(): Promise<{ readonly ok: true }> {
      if (HostProcess.Platform.defaultValue() !== "darwin") {
        throw new FridayError({
          status: 400,
          detail: "Opening the CodexBar app is only supported on macOS.",
        });
      }
      return new Promise((resolve, reject) => {
        NodeChildProcess.execFile(
          "/usr/bin/open",
          ["-a", "CodexBar"],
          { timeout: 10_000 },
          (err) => {
            if (err) {
              reject(
                new FridayError({
                  status: 404,
                  detail: "CodexBar app could not be opened. Check that it is installed.",
                }),
              );
              return;
            }
            resolve({ ok: true });
          },
        );
      });
    },
  };
}
