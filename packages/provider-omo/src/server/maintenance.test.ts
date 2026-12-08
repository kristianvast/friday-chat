import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";

import {
  maybeAutoUpdateOmo,
  parseOmoUpdateDryRunVersion,
  resetOmoAutoUpdateStateForTest,
  resolveOmoMaintenanceCapabilities,
} from "./maintenance.ts";
import { OMO_PROVIDER } from "./capabilities.ts";

it("parses available and up-to-date versions from omo update --dry-run", () => {
  assert.strictEqual(
    parseOmoUpdateDryRunVersion("omo 5.1.102 is available (running 5.1.101). Replace this binary:"),
    "5.1.102",
  );
  assert.strictEqual(
    parseOmoUpdateDryRunVersion("omo 5.1.101 is the newest stable release"),
    "5.1.101",
  );
  assert.strictEqual(
    parseOmoUpdateDryRunVersion("omo 5.2.0-beta.1 is the newest beta release"),
    "5.2.0-beta.1",
  );
  assert.strictEqual(parseOmoUpdateDryRunVersion("unknown command: update"), null);
});

it.live("resolves latest version via omo update --dry-run and falls back to GitHub releases", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-maint-" });

    const modernOmo = writeFakeCli({
      directory: dir,
      name: "omo-modern",
      source: `process.stdout.write("omo 5.1.105 is available (running 5.1.101)\\n");`,
    });
    const unusedHttp = HttpClient.make(() =>
      Effect.die("HTTP fallback should not run when CLI dry-run succeeds"),
    );
    const caps = resolveOmoMaintenanceCapabilities({
      cwd: dir,
      env: { ...process.env, FRIDAY_OMO_BIN: modernOmo },
      homeDir: dir,
      spawner,
      httpClient: unusedHttp,
    });
    assert.strictEqual(caps.update?.executable, modernOmo);
    assert.deepEqual(caps.update?.args, ["update"]);
    assert.strictEqual(yield* caps.lookupLatestVersion!, "5.1.105");

    const oldOmo = writeFakeCli({
      directory: dir,
      name: "omo-old",
      source: `process.stderr.write("Unknown option update\\n"); process.exit(1);`,
    });
    const githubHttp = HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ tag_name: "v5.1.106" }), { status: 200 }),
        ),
      ),
    );
    const fallbackCaps = resolveOmoMaintenanceCapabilities({
      cwd: dir,
      env: { ...process.env, FRIDAY_OMO_BIN: oldOmo },
      homeDir: dir,
      spawner,
      httpClient: githubHttp,
    });
    assert.strictEqual(yield* fallbackCaps.lookupLatestVersion!, "5.1.106");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("auto-updates omo once per target version when behind_latest and invokes onUpdated", () =>
  Effect.gen(function* () {
    resetOmoAutoUpdateStateForTest();
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "friday-omo-autoupdate-" });
    const countFile = `${dir}/runs.txt`;
    const fakeOmo = writeFakeCli({
      directory: dir,
      name: "omo",
      source: `
import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(countFile)}, process.argv.slice(2).join(" ") + "\\n");
process.stdout.write("omo updated 5.1.90 -> 5.1.101\\n");
`,
    });
    const caps = resolveOmoMaintenanceCapabilities({
      cwd: dir,
      env: { ...process.env, FRIDAY_OMO_BIN: fakeOmo },
      homeDir: dir,
      spawner,
      httpClient: HttpClient.make(() => Effect.die("unused")),
    });

    let refreshed = 0;
    const baseSnapshot = {
      instanceId: ProviderInstanceId.make("omo"),
      driver: OMO_PROVIDER,
      enabled: true,
      displayName: "OmO",
      installed: true,
      version: "5.1.90",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-08T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
      versionAdvisory: {
        status: "behind_latest",
        currentVersion: "5.1.90",
        latestVersion: "5.1.101",
        checkedAt: "2026-12-08T00:00:00.000Z",
        canUpdate: true,
        updateCommand: "omo update",
      },
    } as unknown as ServerProvider;

    yield* maybeAutoUpdateOmo({
      snapshot: baseSnapshot,
      capabilities: caps,
      cwd: dir,
      spawner,
      onUpdated: Effect.sync(() => {
        refreshed += 1;
      }),
    });
    yield* maybeAutoUpdateOmo({
      snapshot: baseSnapshot,
      capabilities: caps,
      cwd: dir,
      spawner,
      onUpdated: Effect.sync(() => {
        refreshed += 1;
      }),
    });

    assert.strictEqual(refreshed, 1);
    const runs = (yield* fs.readFileString(countFile)).trim().split("\n");
    assert.deepEqual(runs, ["update"]);
    resetOmoAutoUpdateStateForTest();
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
