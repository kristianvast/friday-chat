import type {
  DesktopUpdateActionResult,
  DesktopUpdateChannel,
  DesktopUpdateCheckResult,
  DesktopUpdateState,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import { createInitialDesktopUpdateState } from "./updateMachine.ts";

export class DesktopUpdateChannelUnavailableError extends Schema.TaggedError<DesktopUpdateChannelUnavailableError>()(
  "DesktopUpdateChannelUnavailableError",
  {
    channel: Schema.String,
  },
) {
  override get message(): string {
    return "Updates are managed by Friday.";
  }
}

export type DesktopUpdateSetChannelError = DesktopUpdateChannelUnavailableError;

export class DesktopUpdates extends Context.Service<
  DesktopUpdates,
  {
    readonly getState: Effect.Effect<DesktopUpdateState>;
    readonly isActionActive: Effect.Effect<boolean>;
    readonly isInstallActive: Effect.Effect<boolean>;
    readonly subscribe: Effect.Effect<
      {
        readonly latest: DesktopUpdateState;
        readonly changes: Stream.Stream<DesktopUpdateState>;
      },
      never,
      Scope.Scope
    >;
    readonly emitState: Effect.Effect<void>;
    readonly disabledReason: Effect.Effect<Option.Option<string>>;
    readonly configure: Effect.Effect<void, never, Scope.Scope>;
    readonly setChannel: (
      channel: DesktopUpdateChannel,
      options?: { readonly minimumVersion?: string | undefined },
    ) => Effect.Effect<DesktopUpdateState, DesktopUpdateSetChannelError>;
    readonly check: (
      reason: string,
      options?: { readonly allowDowngrade?: boolean },
    ) => Effect.Effect<DesktopUpdateCheckResult>;
    readonly download: Effect.Effect<DesktopUpdateActionResult>;
    readonly install: Effect.Effect<DesktopUpdateActionResult>;
    readonly installPrepared: (expectedVersion: string) => Effect.Effect<DesktopUpdateActionResult>;
  }
>()("@t3tools/desktop/updates/DesktopUpdates") {}

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopState = yield* DesktopState.DesktopState;
  const electronShell = yield* ElectronShell.ElectronShell;

  const state: DesktopUpdateState = {
    ...createInitialDesktopUpdateState(environment.appVersion, environment.runtimeInfo, "latest"),
    enabled: true,
    status: "idle",
  };

  const openFridayUpdater = electronShell.openExternal("friday://updates");

  return DesktopUpdates.of({
    getState: Effect.succeed(state),
    isActionActive: Effect.succeed(false),
    isInstallActive: Effect.succeed(false),
    subscribe: Effect.succeed({
      latest: state,
      changes: Stream.empty,
    }),
    emitState: Effect.void,
    disabledReason: Effect.succeedNone,
    configure: Ref.set(desktopState.canInstallUpdates, false),
    setChannel: Effect.fn("DesktopUpdates.setChannel")(function* () {
      return state;
    }),
    check: Effect.fn("DesktopUpdates.check")(function* (_reason) {
      const opened = yield* openFridayUpdater;
      return {
        checked: opened,
        state: opened ? state : { ...state, message: "Open Friday to check for updates." },
      };
    }),
    download: Effect.gen(function* () {
      const opened = yield* openFridayUpdater;
      return { accepted: opened, completed: opened, state };
    }),
    install: Effect.gen(function* () {
      const opened = yield* openFridayUpdater;
      return { accepted: opened, completed: opened, state };
    }),
    installPrepared: Effect.fn("DesktopUpdates.installPrepared")(function* (_expectedVersion) {
      const opened = yield* openFridayUpdater;
      return {
        accepted: opened,
        completed: opened,
        state,
      };
    }),
  });
});

export const layer = Layer.effect(DesktopUpdates, make);
