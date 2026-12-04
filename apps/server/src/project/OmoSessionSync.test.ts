import { expect, it } from "@effect/vitest";
import {
  ProjectId,
  type AgentSessionProjectCandidate,
  type AgentSessionSource,
  type Project,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as AgentSessionImporter from "./AgentSessionImporter.ts";
import * as AgentSessionScanner from "./AgentSessionScanner.ts";
import * as OmoSessionSync from "./OmoSessionSync.ts";
import * as ProjectService from "./ProjectService.ts";

const timestamp = "2026-12-02T10:00:00.000Z";

const project = (id: string, workspaceRoot: string, deletedAt: string | null = null): Project => ({
  id: ProjectId.make(id),
  title: workspaceRoot.split("/").at(-1) ?? id,
  workspaceRoot,
  defaultModelSelection: null,
  scripts: [],
  createdAt: timestamp,
  updatedAt: timestamp,
  deletedAt,
});

const candidate = (
  path: string,
  sources: ReadonlyArray<AgentSessionSource>,
  projectId?: string,
  lastActiveAt = timestamp,
): AgentSessionProjectCandidate => ({
  path,
  title: path.split("/").at(-1) ?? path,
  ...(projectId === undefined ? {} : { projectId: ProjectId.make(projectId) }),
  sources,
  threadCount: 1,
  lastActiveAt,
  alreadyImported: projectId !== undefined,
});

it.effect(
  "adds a project per omo folder, imports it again only after new activity, and skips deleted projects and scratch folders",
  () =>
    Effect.gen(function* () {
      const stored = new Map<string, Project>([
        ["/work/known", project("known", "/work/known")],
        ["/work/removed", project("removed", "/work/removed", timestamp)],
      ]);
      const created: Array<string> = [];
      const imported: Array<string> = [];
      let knownActiveAt = timestamp;
      const layer = Layer.mergeAll(
        Layer.mock(AgentSessionScanner.AgentSessionScanner)({
          scan: Effect.sync(() => ({
            candidates: [
              candidate("/work/known", ["omo"], "known", knownActiveAt),
              candidate("/work/fresh", ["omo", "codex"]),
              candidate("/work/removed", ["omo"]),
              candidate("/work/codex-only", ["codex"]),
              candidate("/private/tmp/scratch-run", ["omo"]),
            ],
            scannedAt: timestamp,
          })),
        }),
        Layer.mock(AgentSessionImporter.AgentSessionImporter)({
          importRecentAgentThreads: (input, options) =>
            Effect.sync(() => {
              expect(options?.active).toBe(true);
              imported.push(input.projectId);
              return { importedCount: 1, skippedCount: 0 };
            }),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: (id) =>
            Effect.succeed(Option.fromNullishOr([...stored.values()].find((p) => p.id === id))),
          getByWorkspaceRoot: (root) => Effect.succeed(Option.fromNullishOr(stored.get(root))),
          bootstrap: (input) =>
            Effect.sync(() => {
              const next = project(input.projectId, input.workspaceRoot);
              stored.set(input.workspaceRoot, next);
              created.push(input.workspaceRoot);
              return { project: next, created: true };
            }),
        }),
        Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(7)),
        ),
      );

      const sync = yield* OmoSessionSync.make(["/private/tmp/"]).pipe(Effect.provide(layer));
      yield* sync();
      yield* sync();
      knownActiveAt = "2026-12-02T10:05:00.000Z";
      yield* sync();

      expect(created).toEqual(["/work/fresh"]);
      expect(imported.filter((id) => id === "known")).toHaveLength(2);
      expect(imported.filter((id) => id === stored.get("/work/fresh")?.id)).toHaveLength(1);
      expect(imported).not.toContain("removed");
    }),
);
