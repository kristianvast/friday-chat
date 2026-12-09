import { type ServerProvider } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { ProviderHost } from "@t3tools/provider-core/server/ProviderHost";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import type { ProviderDriver } from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { enrichProviderSnapshotWithVersionAdvisory } from "@t3tools/provider-core/server/maintenanceResolver";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import type { ManagedServerProvider } from "@t3tools/provider-core/server/snapshot";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import {
  parseCliVersionResult,
  parseGenericCliVersion,
  providerModelsFromSettings,
  spawnAndCollect,
} from "@t3tools/provider-core/server/snapshotProbe";
import type * as Path from "effect/Path";
import type * as FileSystem from "effect/FileSystem";
import type { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import {
  findInstalledOmoBinary,
  isDefaultOmoBinaryPath,
  withOmoAgentDirectory,
} from "../binary.ts";
import { CASUAL_AGENT_FOLDER, ensureAgentFolders, ensureComplexRules } from "../agentFolders.ts";
import { canAutoInstallOmo, resolveOmoHomeDir } from "../installer.ts";
import { discoverOmo, discoverOmoCommandsForCwd, OMO_DEFAULT_MODEL } from "./status.ts";
import { runtimeModes } from "./launch.ts";
import { maybeAutoUpdateOmo, resolveOmoMaintenanceCapabilities } from "./maintenance.ts";
import { makeTextGeneration } from "./textGeneration.ts";
import { omoUsageReader } from "./usage.ts";
import { OmoSettings } from "../settings.ts";
import { createOmoAdapter, defaultOmoSettings, omoBinary } from "./adapter.ts";
import { OMO_LABEL, OMO_PROVIDER } from "./capabilities.ts";

export type OmoDriverEnv =
  | ProviderHost
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | Path.Path
  | HttpClient.HttpClient
  | ProviderLatestVersions.ProviderLatestVersions
  | McpProviderSessions;

export const OmoDriver: ProviderDriver<OmoSettings, OmoDriverEnv, Path.Path> = {
  driverKind: OMO_PROVIDER,
  usage: omoUsageReader,
  configSchema: OmoSettings,
  defaultConfig: defaultOmoSettings,
  metadata: { displayName: OMO_LABEL, supportsMultipleInstances: true },
  create: Effect.fn("OmoDriver.create")(function* (input) {
    const host = yield* ProviderHost;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const httpClient = yield* HttpClient.HttpClient;
    const latestVersions = yield* ProviderLatestVersions.ProviderLatestVersions;
    const { instanceId, enabled, config, accentColor, displayName } = input;
    const mergedEnv = yield* mergeProviderInstanceEnvironment(input.environment, process.env);
    const homeDir = resolveOmoHomeDir(mergedEnv);
    const env = withOmoAgentDirectory(mergedEnv, config, homeDir);
    const prepareFolders = () => {
      if (enabled && config.agentFolder === CASUAL_AGENT_FOLDER)
        ensureAgentFolders(homeDir, { env });
      else if (enabled) ensureComplexRules(homeDir, env);
    };
    prepareFolders();
    const binary = () => omoBinary(config, env);
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const fail = (cause: unknown) =>
      new ProviderDriverError({
        driver: OMO_PROVIDER,
        instanceId,
        detail: "Could not initialize Friday Engine.",
        cause,
      });
    const continuationIdentity = {
      driverKind: OMO_PROVIDER,
      continuationKey: `${OMO_PROVIDER}:session-file`,
    };
    let managedSnapshot: ManagedServerProvider | undefined;
    let installProgressMessage: string | null = null;
    let installErrorMessage: string | null = null;
    const triggerSnapshotRefresh = () => {
      if (managedSnapshot) runFork(managedSnapshot.refresh.pipe(Effect.ignore));
    };
    const orchestrationAdapter = yield* createOmoAdapter(input, {
      onInstallProgress: (progress) => {
        if (installProgressMessage === progress.message) return;
        installProgressMessage = progress.message;
        installErrorMessage = null;
        triggerSnapshotRefresh();
      },
      onInstallError: (message) => {
        installProgressMessage = null;
        installErrorMessage = `Could not install Friday Engine: ${message}`;
        triggerSnapshotRefresh();
      },
      onInstallSuccess: () => {
        installProgressMessage = null;
        installErrorMessage = null;
        prepareFolders();
        triggerSnapshotRefresh();
      },
    }).pipe(Effect.mapError(fail));
    const initial = (checkedAt: string): ServerProvider => ({
      instanceId,
      driver: OMO_PROVIDER,
      enabled,
      displayName: displayName ?? OMO_LABEL,
      ...(accentColor ? { accentColor } : {}),
      continuation: { groupKey: continuationIdentity.continuationKey },
      supportedRuntimeModes: runtimeModes,
      supportsTextGeneration: true,
      supportsConversationRollback: true,
      supportsInteractiveSubagents: true,
      supportsStoppingNativeSubagents: true,
      reportsContextWindow: true,
      installed: false,
      version: null,
      status: "warning",
      auth: { status: "unknown" },
      checkedAt,
      models: providerModelsFromSettings([], config.customModels, null),
      slashCommands: [],
      skills: [],
      message: enabled ? "Checking Friday Engine availability." : "Friday Engine is disabled.",
    });
    const timestamp = DateTime.now.pipe(Effect.map(DateTime.formatIso));
    const check = Effect.gen(function* (): Effect.fn.Return<ServerProvider> {
      const checkedAt = yield* timestamp;
      const base = initial(checkedAt);
      if (!enabled) return base;
      if (
        isDefaultOmoBinaryPath(config.binaryPath) &&
        findInstalledOmoBinary({ env, homeDir }) === undefined &&
        canAutoInstallOmo()
      ) {
        const { message: _initialMessage, ...pending } = base;
        const defaultModels = providerModelsFromSettings(
          [OMO_DEFAULT_MODEL],
          config.customModels,
          null,
        );
        if (installProgressMessage !== null) {
          return {
            ...pending,
            installed: false,
            version: null,
            status: "warning",
            models: defaultModels,
            message: installProgressMessage,
          };
        }
        if (installErrorMessage !== null) {
          return {
            ...pending,
            installed: false,
            version: null,
            status: "error",
            models: defaultModels,
            message: installErrorMessage,
          };
        }
        return {
          ...pending,
          installed: false,
          version: null,
          status: "ready",
          models: defaultModels,
          message: "Friday Engine will install automatically on first use.",
        };
      }
      const executable = binary();
      const cwd = host.paths.cwd;
      const [version, models] = yield* Effect.all(
        [
          spawnAndCollect(executable, ChildProcess.make(executable, ["--version"], { cwd, env }), {
            maxStdoutBytes: 64 * 1024,
          }).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Effect.timeout("5 seconds"),
            Effect.result,
          ),
          Effect.tryPromise({
            try: (signal) => discoverOmo({ binary: executable, cwd, env, signal }),
            catch: fail,
          }).pipe(Effect.result),
        ],
        { concurrency: "unbounded" },
      );
      const { message: _initialMessage, ...ready } = base;
      const versionLabel =
        version._tag === "Success"
          ? parseCliVersionResult(version.success, parseGenericCliVersion)
          : null;
      if (models._tag === "Failure") {
        return {
          ...ready,
          installed: version._tag === "Success" && version.success.code === 0,
          version: versionLabel,
          status: "error",
          message: "Friday Engine could not report its model catalog.",
        };
      }
      return {
        ...ready,
        installed: true,
        version: versionLabel,
        status: models.success.models.length > 0 ? "ready" : "warning",
        ...(models.success.models.length === 0
          ? { message: "Friday Engine reported no available models." }
          : {}),
        ...models.success,
        models: providerModelsFromSettings(models.success.models, config.customModels, null),
      };
    });
    const resolveMaintenance = () =>
      Effect.sync(() =>
        resolveOmoMaintenanceCapabilities({
          cwd: host.paths.cwd,
          env,
          spawner,
          httpClient,
        }),
      );
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(config);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<OmoSettings>>({
      resolveMaintenance,
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: () => timestamp.pipe(Effect.map(initial)),
      checkProvider: check,
      enrichSnapshot: ({ settings, snapshot: currentSnapshot, publishSnapshot }) =>
        resolveMaintenance().pipe(
          Effect.flatMap((maintenanceCapabilities) =>
            enrichProviderSnapshotWithVersionAdvisory(currentSnapshot, maintenanceCapabilities, {
              enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
            }).pipe(
              Effect.tap((enriched) => publishSnapshot(enriched)),
              Effect.tap((enriched) =>
                settings.enableProviderUpdateChecks !== false
                  ? maybeAutoUpdateOmo({
                      snapshot: enriched,
                      capabilities: maintenanceCapabilities,
                      cwd: host.paths.cwd,
                      spawner,
                      onUpdated: managedSnapshot
                        ? managedSnapshot.refresh.pipe(Effect.asVoid)
                        : Effect.void,
                    }).pipe(Effect.forkDetach)
                  : Effect.void,
              ),
              Effect.asVoid,
            ),
          ),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.provideService(ProviderLatestVersions.ProviderLatestVersions, latestVersions),
        ),
    }).pipe(Effect.mapError(fail));
    managedSnapshot = snapshot;
    return {
      driverKind: OMO_PROVIDER,
      enabled,
      instanceId,
      displayName,
      accentColor,
      continuationIdentity,
      orchestrationAdapter,
      snapshot,
      textGeneration: makeTextGeneration(binary, env, enabled),
      snapshotForCwd: (workspaceCwd) =>
        !enabled ||
        (isDefaultOmoBinaryPath(config.binaryPath) &&
          findInstalledOmoBinary({ env, homeDir }) === undefined &&
          canAutoInstallOmo())
          ? snapshot.getSnapshot
          : Effect.all([
              snapshot.getSnapshot,
              Effect.tryPromise({
                try: (signal) =>
                  discoverOmoCommandsForCwd({ binary: binary(), cwd: workspaceCwd, env, signal }),
                catch: fail,
              }),
            ]).pipe(
              Effect.map(([machine, commands]) => ({
                ...machine,
                ...commands,
                slashCommandsPending: false,
              })),
            ),
    };
  }),
};
