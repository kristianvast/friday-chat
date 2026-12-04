import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";

describe("DesktopUpdates", () => {
  it.effect("routes check, download, and install to Friday's updater URL", () =>
    Effect.gen(function* () {
      const opened: unknown[] = [];
      const envLayer = DesktopEnvironment.layer({
        dirname: "/repo/apps/desktop/dist-electron",
        homeDirectory: "/Users/alice",
        platform: "darwin",
        processArch: "arm64",
        appVersion: "1.0.0",
        appPath:
          "/Applications/Friday.app/Contents/Helpers/Friday Agents Chat.app/Contents/Resources/app.asar",
        isPackaged: true,
        resourcesPath:
          "/Applications/Friday.app/Contents/Helpers/Friday Agents Chat.app/Contents/Resources",
        runningUnderArm64Translation: false,
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            NodeServices.layer,
            NodePath.layerPosix,
            DesktopConfig.layerTest({ T3CODE_HOME: "/tmp/friday-agents-chat-test" }),
          ),
        ),
      );
      const layer = DesktopUpdates.layer.pipe(
        Layer.provide(envLayer),
        Layer.provideMerge(DesktopState.layer),
        Layer.provide(
          Layer.succeed(ElectronShell.ElectronShell, {
            openExternal: (rawUrl) =>
              Effect.sync(() => {
                opened.push(rawUrl);
                return true;
              }),
            openSystemSettings: () => Effect.succeed(false),
            copyText: () => Effect.void,
          }),
        ),
      );

      yield* Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        const desktopState = yield* DesktopState.DesktopState;
        yield* updates.configure;
        assert.isFalse(yield* Ref.get(desktopState.canInstallUpdates));

        const checkResult = yield* updates.check("menu");
        assert.isTrue(checkResult.checked);

        const downloadResult = yield* updates.download;
        assert.isTrue(downloadResult.accepted);

        const installResult = yield* updates.install;
        assert.isTrue(installResult.accepted);
      }).pipe(Effect.provide(layer));

      assert.deepEqual(opened, ["friday://updates", "friday://updates", "friday://updates"]);
    }),
  );
});
