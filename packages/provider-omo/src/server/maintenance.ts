// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import type { ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { ProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenance";
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";

import { resolveOmoUpdateBinary } from "../binary.ts";
import { OMO_PROVIDER } from "./capabilities.ts";

const OMO_RELEASES_API_URL =
  "https://api.github.com/repos/code-yeongyu/oh-my-openagent/releases/latest";
const OMO_DRY_RUN_TIMEOUT = "15 seconds";
const OMO_RELEASE_LOOKUP_TIMEOUT = "10 seconds";
const OMO_AUTO_UPDATE_TIMEOUT = "3 minutes";
const OMO_UPDATE_LOCK_KEY = "omo-native";

const GithubLatestRelease = Schema.Struct({
  tag_name: Schema.String,
});
const decodeGithubLatestRelease = Schema.decodeUnknownOption(
  Schema.fromJsonString(GithubLatestRelease),
);

export function parseOmoUpdateDryRunVersion(output: string): string | null {
  const available = /\bomo\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s+is available\b/i.exec(output);
  if (available?.[1]) return available[1];
  const newest = /\bomo\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s+is the newest\b/i.exec(output);
  if (newest?.[1]) return newest[1];
  return null;
}

export function fetchLatestOmoReleaseVersion(
  httpClient: HttpClient.HttpClient,
): Effect.Effect<string | null> {
  return httpClient
    .execute(
      HttpClientRequest.get(OMO_RELEASES_API_URL).pipe(
        HttpClientRequest.setHeader("Accept", "application/vnd.github+json"),
        HttpClientRequest.setHeader("User-Agent", "friday-chat"),
      ),
    )
    .pipe(
      Effect.flatMap((response) =>
        response.status >= 200 && response.status < 300 ? response.text : Effect.succeed(""),
      ),
      Effect.timeout(OMO_RELEASE_LOOKUP_TIMEOUT),
      Effect.map((body) => {
        const parsed = decodeGithubLatestRelease(body);
        if (parsed._tag === "None") return null;
        const version = parsed.value.tag_name.trim().replace(/^v/i, "");
        return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) ? version : null;
      }),
      Effect.orElseSucceed(() => null),
    );
}

export function resolveOmoMaintenanceCapabilities(input: {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly httpClient: HttpClient.HttpClient;
}): ProviderMaintenanceCapabilities {
  const updateBinary = resolveOmoUpdateBinary({
    homeDir: input.homeDir ?? NodeOS.homedir(),
    env: input.env,
  });

  const lookupViaCli = spawnAndCollect(
    updateBinary,
    ChildProcess.make(updateBinary, ["update", "--dry-run"], {
      cwd: input.cwd,
      env: input.env,
    }),
    { maxStdoutBytes: 16 * 1024 },
  ).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, input.spawner),
    Effect.timeout(OMO_DRY_RUN_TIMEOUT),
    Effect.map((result) => parseOmoUpdateDryRunVersion(`${result.stdout}\n${result.stderr}`)),
    Effect.orElseSucceed(() => null),
  );

  return {
    provider: OMO_PROVIDER,
    packageName: null,
    update: {
      command: "omo update",
      executable: updateBinary,
      args: ["update"],
      lockKey: OMO_UPDATE_LOCK_KEY,
      env: input.env,
    },
    lookupLatestVersion: lookupViaCli.pipe(
      Effect.filterOrElse(
        (fromCli) => fromCli !== null,
        () => fetchLatestOmoReleaseVersion(input.httpClient),
      ),
    ),
    latestVersionCacheKey: "omo:latest",
    manualCommand: "omo update",
  };
}

export function runOmoUpdate(input: {
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir: string;
  readonly signal?: AbortSignal;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      resolveOmoUpdateBinary({ homeDir: input.homeDir, env: input.env }),
      ["update"],
      {
        env: input.env,
        timeout: 180_000,
        maxBuffer: 1024 * 1024,
        ...(input.signal ? { signal: input.signal } : {}),
      },
      (error, _stdout, stderr) =>
        error ? reject(new Error(stderr.trim() || error.message)) : resolve(),
    );
  });
}

let autoUpdateInFlight = false;
const attemptedAutoUpdateVersions = new Set<string>();

export function resetOmoAutoUpdateStateForTest(): void {
  autoUpdateInFlight = false;
  attemptedAutoUpdateVersions.clear();
}

export const maybeAutoUpdateOmo = Effect.fn("Omo.maybeAutoUpdateOmo")(function* (input: {
  readonly snapshot: ServerProvider;
  readonly capabilities: ProviderMaintenanceCapabilities;
  readonly cwd: string;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly onUpdated: Effect.Effect<void>;
}) {
  const advisory = input.snapshot.versionAdvisory;
  const update = input.capabilities.update;
  if (
    !advisory ||
    advisory.status !== "behind_latest" ||
    !advisory.canUpdate ||
    !advisory.latestVersion ||
    !update
  ) {
    return;
  }
  const targetVersion = advisory.latestVersion;
  if (autoUpdateInFlight || attemptedAutoUpdateVersions.has(targetVersion)) {
    return;
  }
  autoUpdateInFlight = true;
  attemptedAutoUpdateVersions.add(targetVersion);
  yield* Effect.logInfo("Auto-updating OmO engine in background", {
    currentVersion: input.snapshot.version,
    targetVersion,
    executable: update.executable,
  });
  const outcome = yield* spawnAndCollect(
    update.executable,
    ChildProcess.make(update.executable, [...update.args], {
      cwd: input.cwd,
      env: update.env,
    }),
    { maxStdoutBytes: 64 * 1024 },
  ).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, input.spawner),
    Effect.timeout(OMO_AUTO_UPDATE_TIMEOUT),
    Effect.result,
    Effect.ensuring(
      Effect.sync(() => {
        autoUpdateInFlight = false;
      }),
    ),
  );
  if (outcome._tag === "Success" && outcome.success.code === 0) {
    yield* Effect.logInfo("OmO engine updated in background", {
      targetVersion,
      output: outcome.success.stdout.trim(),
    });
    yield* input.onUpdated.pipe(Effect.ignore);
    return;
  }
  yield* Effect.logWarning("Background OmO engine auto-update did not succeed", {
    targetVersion,
    ...(outcome._tag === "Success"
      ? {
          code: outcome.success.code,
          stderr: outcome.success.stderr.trim(),
          stdout: outcome.success.stdout.trim(),
        }
      : { cause: String(outcome.failure) }),
  });
});
