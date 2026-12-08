import { CommandId, ProjectId, type AgentSessionProjectCandidate } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as NodeOS from "node:os";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { piHome } from "@t3tools/provider-pi/server/usage";

import { createFridayPaths } from "../friday/fridayPaths.ts";
import { forkParked } from "../serverActivation.ts";
import * as AgentSessionImporter from "./AgentSessionImporter.ts";
import * as AgentSessionScanner from "./AgentSessionScanner.ts";
import * as ProjectService from "./ProjectService.ts";

// A project the user deleted is never recreated, so removing one is a way out of the sync.
const SYNC_WINDOW = Duration.seconds(10);
// The first full read is heavy; letting threads resumed at startup reach OmO first keeps their prompts on time.
const STARTUP_DELAY = Duration.seconds(30);

const within = (path: string, root: string) => `${path}/`.startsWith(`${root.replace(/\/$/, "")}/`);

export const make = Effect.fn("OmoSessionSync.make")(function* (
  scratchRoots: ReadonlyArray<string>,
) {
  const scanner = yield* AgentSessionScanner.AgentSessionScanner;
  const importer = yield* AgentSessionImporter.AgentSessionImporter;
  const projects = yield* ProjectService.ProjectService;
  const random = yield* SecureRandom.SecureRandom;

  const projectFor = Effect.fn("OmoSessionSync.projectFor")(function* (
    candidate: AgentSessionProjectCandidate,
  ) {
    const existing =
      candidate.projectId === undefined
        ? yield* projects.getByWorkspaceRoot(candidate.path, { includeDeleted: true })
        : yield* projects.getById(candidate.projectId, { includeDeleted: true });
    if (Option.isSome(existing)) {
      return existing.value.deletedAt === null ? Option.some(existing.value.id) : Option.none();
    }
    const commandId = CommandId.make(`omo-sync:${yield* random.uuidV4()}`);
    const { project } = yield* projects.bootstrap({
      commandId,
      projectId: ProjectId.make(commandId),
      title: candidate.title,
      workspaceRoot: candidate.path,
    });
    return Option.some(project.id);
  });

  // Every import reads all imported threads, so a folder is imported again only after new activity.
  const importedAt = new Map<string, string | null>();

  return Effect.fn("OmoSessionSync.sync")(function* () {
    const { candidates } = yield* scanner.scan;
    for (const candidate of candidates) {
      if (!candidate.sources.includes("omo")) continue;
      if (scratchRoots.some((root) => within(candidate.path, root))) continue;
      if (
        importedAt.has(candidate.path) &&
        importedAt.get(candidate.path) === candidate.lastActiveAt
      )
        continue;
      yield* projectFor(candidate).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.void,
            onSome: (projectId) =>
              importer
                .importRecentAgentThreads(
                  { projectId, expectedWorkspaceRoot: candidate.path },
                  { active: true },
                )
                .pipe(
                  Effect.tap(() =>
                    Effect.sync(() => importedAt.set(candidate.path, candidate.lastActiveAt)),
                  ),
                  Effect.asVoid,
                ),
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("omo-session-sync.project-failed", { path: candidate.path, cause }),
        ),
      );
    }
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const tempDir = path.resolve(NodeOS.tmpdir());
    const realTempDir = yield* fileSystem
      .realPath(tempDir)
      .pipe(Effect.orElseSucceed(() => tempDir));
    const sync = yield* make([tempDir, realTempDir, "/tmp", "/private/tmp"]);
    const environment = yield* HostProcess.Environment;
    const homeDir = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    const sessionsDir = path.join(
      createFridayPaths({ homeDir: piHome(environment, homeDir, platform), env: environment })
        .omoAgentDir,
      "sessions",
    );
    const run = sync().pipe(
      Effect.catchCause((cause) => Effect.logWarning("omo-session-sync.failed", { cause })),
    );
    const changes = fileSystem
      .watch(sessionsDir, { recursive: true })
      .pipe(Stream.groupedWithin(Number.MAX_SAFE_INTEGER, SYNC_WINDOW));
    yield* forkParked(
      Effect.sleep(STARTUP_DELAY).pipe(
        Effect.andThen(run),
        Effect.andThen(Stream.runForEach(changes, () => run)),
        Effect.catchCause((cause) =>
          Effect.logWarning("omo-session-sync.watch-failed", { sessionsDir, cause }),
        ),
      ),
    );
  }),
);
