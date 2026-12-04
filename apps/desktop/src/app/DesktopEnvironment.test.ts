import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";

const defaultInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "0.0.22",
  appPath: "/Applications/T3 Code.app/Contents/Resources/app.asar",
  isPackaged: false,
  resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) =>
  DesktopEnvironment.layer({
    ...defaultInput,
    ...overrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const makeEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) => DesktopEnvironment.DesktopEnvironment.pipe(Effect.provide(layerEnvironment(overrides, env)));

describe("DesktopEnvironment", () => {
  it.effect("uses the packaged Windows server sidecar as the backend root", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({
        platform: "win32",
        isPackaged: true,
        appPath: "/install/resources/app.asar",
        resourcesPath: "/install/resources",
      });

      assert.equal(environment.appRoot, "/install/resources/app.asar");
      assert.equal(environment.serverRoot, "/install/resources/server.asar");
      assert.equal(
        environment.backendEntryPath,
        "/install/resources/server.asar/apps/server/dist/bin.mjs",
      );
      assert.equal(
        environment.clientAssetsDir,
        "/install/resources/server.asar/apps/server/dist/client",
      );
    }),
  );

  it.effect("keeps implicit development state separate from production state", () =>
    Effect.gen(function* () {
      const development = yield* makeEnvironment(
        {},
        { VITE_DEV_SERVER_URL: "http://localhost:5173" },
      );
      const production = yield* makeEnvironment();

      assert.equal(development.stateDir, "/Users/alice/.friday-agents/dev");
      assert.equal(production.stateDir, "/Users/alice/.friday-agents/userdata");
    }),
  );
  it.effect.each(["default", "existing destination", "T3CODE_HOME"] as const)(
    "resolves desktop state with a legacy home and %s",
    (mode) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const homeDirectory = yield* fs.makeTempDirectoryScoped();
        const legacyBaseDir = path.join(homeDirectory, ".friday-complex");
        const baseDir = path.join(homeDirectory, ".friday-agents");
        const override = path.join(homeDirectory, "custom");
        yield* fs.makeDirectory(legacyBaseDir);
        yield* fs.writeFileString(path.join(legacyBaseDir, "marker"), "legacy");
        if (mode === "existing destination") yield* fs.makeDirectory(baseDir);

        const environment = yield* makeEnvironment(
          { homeDirectory },
          mode === "T3CODE_HOME" ? { T3CODE_HOME: override } : {},
        );

        assert.equal(
          environment.stateDir,
          path.join(mode === "T3CODE_HOME" ? override : baseDir, "userdata"),
        );
        assert.equal(yield* fs.exists(legacyBaseDir), mode !== "default");
        assert.equal(yield* fs.exists(baseDir), mode !== "T3CODE_HOME");
        assert.equal(
          yield* fs.readFileString(
            path.join(mode === "default" ? baseDir : legacyBaseDir, "marker"),
          ),
          "legacy",
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
