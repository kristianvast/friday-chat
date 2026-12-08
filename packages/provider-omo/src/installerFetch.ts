// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Schema from "effect/Schema";

const DEFAULT_BASE_URL = "https://get.omo.dev";
const GITHUB_DOWNLOAD_BASE = "https://github.com/code-yeongyu/oh-my-openagent/releases/download";
const GITHUB_LATEST_API =
  "https://api.github.com/repos/code-yeongyu/oh-my-openagent/releases/latest";
const NPM_DIST_TAGS_URL = "https://registry.npmjs.org/-/package/omo-ai/dist-tags";
const VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
const METADATA_TIMEOUT_MS = 15_000;

export { DEFAULT_BASE_URL, GITHUB_DOWNLOAD_BASE, METADATA_TIMEOUT_MS, VERSION_PATTERN };

export class OmoInstallError extends Schema.TaggedError<
  OmoInstallError,
  { readonly brand: unique symbol }
>()("OmoInstallError", {
  code: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export const isOmoInstallError = Schema.is(OmoInstallError);

export function detectOmoAssets({
  platform = HostProcess.Platform.defaultValue(),
  arch = HostProcess.Architecture.defaultValue(),
  readCpuInfo = () => {
    try {
      return NodeFS.readFileSync("/proc/cpuinfo", "utf8");
    } catch {
      return "";
    }
  },
  isMusl = () => {
    if (NodeFS.existsSync("/etc/alpine-release")) return true;
    try {
      return NodeFS.readdirSync("/lib").some((name) => name.startsWith("ld-musl-"));
    } catch {
      return false;
    }
  },
}: {
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly readCpuInfo?: () => string;
  readonly isMusl?: () => boolean;
} = {}): readonly string[] {
  if (platform === "win32") {
    if (arch === "arm64") return ["omo-windows-arm64.exe"];
    if (arch === "x64") return ["omo-windows-x64.exe", "omo-windows-x64-baseline.exe"];
    throw new OmoInstallError({
      code: "unsupported_arch",
      message: `Unsupported Windows architecture: ${arch}`,
    });
  }
  if (platform === "linux") {
    const libc = isMusl() ? "-musl" : "";
    if (arch === "arm64") return [`omo-linux-arm64${libc}`];
    if (arch === "x64") {
      const cpu = /\bavx2\b/i.test(readCpuInfo()) ? "" : "-baseline";
      return [`omo-linux-x64${libc}${cpu}`];
    }
    throw new OmoInstallError({
      code: "unsupported_arch",
      message: `Unsupported Linux architecture: ${arch}`,
    });
  }
  throw new OmoInstallError({
    code: "unsupported_platform",
    message: `Automatic OmO install is not enabled on ${platform}`,
  });
}

export function parseExpectedSha256(sumsText: string, asset: string): string | undefined {
  for (const rawLine of sumsText.split(/\r?\n/)) {
    const match = /^\s*([0-9a-fA-F]{64})\s+\*?(\S+)\s*$/.exec(rawLine);
    if (match?.[1] && match[2] === asset) return match[1].toLowerCase();
  }
  return undefined;
}

function combinedSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

export async function fetchText(
  fetchFn: typeof fetch,
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetchFn(url, {
    headers: { "User-Agent": "friday-agents-chat/1" },
    signal: combinedSignal(timeoutMs, signal),
  });
  if (!response.ok) {
    throw new OmoInstallError({
      code: "http_status",
      message: `${url} returned HTTP ${response.status}`,
    });
  }
  return await response.text();
}

export async function resolveOmoVersion(input: {
  readonly fetchFn: typeof fetch;
  readonly baseUrl: string;
  readonly channel: string;
  readonly usePublicFallbacks: boolean;
  readonly signal?: AbortSignal;
}): Promise<string> {
  if (VERSION_PATTERN.test(input.channel)) return input.channel;
  try {
    const mirror = (
      await fetchText(
        input.fetchFn,
        `${input.baseUrl}/channels/${encodeURIComponent(input.channel)}`,
        METADATA_TIMEOUT_MS,
        input.signal,
      )
    ).trim();
    if (VERSION_PATTERN.test(mirror)) return mirror;
  } catch (error) {
    if (!input.usePublicFallbacks) {
      throw new OmoInstallError({
        code: "version_lookup_failed",
        message: `Could not resolve OmO channel '${input.channel}' from ${input.baseUrl}: ${error instanceof Error ? error.message : String(error)}`,
        cause: error,
      });
    }
  }
  const fromNpm = await fetchText(
    input.fetchFn,
    NPM_DIST_TAGS_URL,
    METADATA_TIMEOUT_MS,
    input.signal,
  )
    .then((raw) => {
      const tags = JSON.parse(raw) as Record<string, unknown>;
      const rawCandidate = tags[input.channel];
      const candidate = typeof rawCandidate === "string" ? rawCandidate : "";
      const normalized = candidate.replace(/^([0-9]+\.[0-9]+\.[0-9]+)-0\./, "$1-");
      return VERSION_PATTERN.test(normalized) ? normalized : undefined;
    })
    .catch(() => undefined);
  if (fromNpm) return fromNpm;

  if (input.channel === "latest") {
    const fromGithub = await fetchText(
      input.fetchFn,
      GITHUB_LATEST_API,
      METADATA_TIMEOUT_MS,
      input.signal,
    )
      .then((raw) => {
        const parsed = JSON.parse(raw) as { readonly tag_name?: unknown };
        const tag =
          typeof parsed.tag_name === "string" ? parsed.tag_name.trim().replace(/^v/i, "") : "";
        return VERSION_PATTERN.test(tag) ? tag : undefined;
      })
      .catch(() => undefined);
    if (fromGithub) return fromGithub;
  }

  throw new OmoInstallError({
    code: "version_lookup_failed",
    message: `Could not determine the latest Friday Engine (OmO) version for channel '${input.channel}'. Check your internet connection and try again.`,
  });
}

export async function downloadToFileVerified(input: {
  readonly fetchFn: typeof fetch;
  readonly urls: readonly string[];
  readonly destPath: string;
  readonly expectedSha256: string;
  readonly onProgress: (percent: number | undefined) => void;
  readonly signal?: AbortSignal;
}): Promise<void> {
  let lastError: unknown;
  for (const url of input.urls) {
    try {
      const response = await input.fetchFn(url, {
        headers: { "User-Agent": "friday-agents-chat/1" },
        signal: combinedSignal(DOWNLOAD_TIMEOUT_MS, input.signal),
      });
      if (!response.ok || !response.body) {
        throw new OmoInstallError({
          code: "http_status",
          message: `${url} returned HTTP ${response.status}`,
        });
      }
      const total = Number(response.headers.get("content-length") ?? 0);
      const hash = NodeCrypto.createHash("sha256");
      const out = NodeFS.createWriteStream(input.destPath);
      let downloaded = 0;
      let lastBucket = -1;
      try {
        for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
          const buf = Buffer.from(chunk);
          hash.update(buf);
          downloaded += buf.length;
          if (!out.write(buf)) {
            await new Promise<void>((resolve) => out.once("drain", resolve));
          }
          if (total > 0) {
            const pct = Math.min(100, Math.round((downloaded / total) * 100));
            const bucket = Math.floor(pct / 10);
            if (bucket !== lastBucket) {
              lastBucket = bucket;
              input.onProgress(pct);
            }
          }
        }
        await new Promise<void>((resolve, reject) => {
          out.on("error", reject);
          out.end(() => resolve());
        });
      } catch (err) {
        out.destroy();
        await NodeFSP.rm(input.destPath, { force: true }).catch(() => undefined);
        throw err;
      }
      const actual = hash.digest("hex");
      if (actual !== input.expectedSha256) {
        await NodeFSP.rm(input.destPath, { force: true }).catch(() => undefined);
        throw new OmoInstallError({
          code: "checksum_mismatch",
          message: `Downloaded Friday Engine checksum mismatch (expected ${input.expectedSha256}, got ${actual}).`,
        });
      }
      return;
    } catch (error) {
      if (isOmoInstallError(error) && error.code === "checksum_mismatch") throw error;
      lastError = error;
    }
  }
  throw new OmoInstallError({
    code: "download_failed",
    message: `Could not download Friday Engine: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    cause: lastError,
  });
}
