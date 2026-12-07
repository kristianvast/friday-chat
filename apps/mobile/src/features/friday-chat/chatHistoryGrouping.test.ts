import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  groupChatHistorySections,
  searchDrawerThreads,
  type DrawerThreadLike,
} from "./chatHistoryGrouping";
import type { ChatSummary } from "./chatTypes";

function makeSummary(id: string, updatedMs: number, overrides?: Partial<ChatSummary>): ChatSummary {
  return {
    id,
    title: `Chat ${id}`,
    updated: Math.floor(updatedMs / 1000),
    pinned: false,
    archived: false,
    ...overrides,
  };
}

function makeThread(
  id: string,
  updatedMs: number,
  overrides?: Partial<DrawerThreadLike>,
): DrawerThreadLike {
  const iso = new Date(updatedMs).toISOString();
  const threadId = ThreadId.make(id);
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: threadId,
    title: `Thread ${id}`,
    archivedAt: null,
    deletedAt: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: threadId,
    },
    pinnedAt: null,
    updatedAt: iso,
    createdAt: iso,
    latestUserMessageAt: iso,
    latestRun: null,
    ...overrides,
  };
}

describe("groupChatHistorySections", () => {
  it("groups pinned, today, yesterday, 7 days, 30 days, and older months while excluding archived", () => {
    const now = new Date(2026, 11, 7, 15, 0, 0);
    const todayMs = new Date(2026, 11, 7, 10, 0, 0).getTime();
    const yesterdayMs = new Date(2026, 11, 6, 18, 0, 0).getTime();
    const fourDaysAgoMs = new Date(2026, 11, 3, 12, 0, 0).getTime();
    const twentyDaysAgoMs = new Date(2026, 10, 17, 12, 0, 0).getTime();
    const olderMs = new Date(2026, 8, 10, 12, 0, 0).getTime();

    const sections = groupChatHistorySections(
      [
        makeSummary("archived", todayMs, { archived: true }),
        makeSummary("pinned", olderMs, { pinned: true }),
        makeSummary("today", todayMs),
        makeSummary("yesterday", yesterdayMs),
        makeSummary("prev7", fourDaysAgoMs),
        makeSummary("prev30", twentyDaysAgoMs),
        makeSummary("older", olderMs),
      ],
      [],
      now,
    );

    expect(sections.map((s) => s.title)).toEqual([
      "Pinned",
      "Today",
      "Yesterday",
      "Previous 7 Days",
      "Previous 30 Days",
      new Date(olderMs).toLocaleDateString(undefined, { month: "long", year: "numeric" }),
    ]);
    expect(sections[0]?.items.map((i) => i.key)).toEqual(["friday:pinned"]);
    expect(sections[1]?.items.map((i) => i.key)).toEqual(["friday:today"]);
  });

  it("merges Friday chats and agent threads sorted by last activity and excludes archived, deleted, and subagent threads", () => {
    const now = new Date(2026, 11, 7, 15, 0, 0);
    const t1 = new Date(2026, 11, 7, 14, 0, 0).getTime();
    const t2 = new Date(2026, 11, 7, 12, 0, 0).getTime();
    const t3 = new Date(2026, 11, 7, 9, 0, 0).getTime();
    const yesterdayNew = new Date(2026, 11, 6, 20, 0, 0).getTime();
    const yesterdayOld = new Date(2026, 11, 6, 10, 0, 0).getTime();

    const sections = groupChatHistorySections(
      [
        makeSummary("chat-mid", t2),
        makeSummary("chat-pinned", yesterdayOld, { pinned: true }),
        makeSummary("chat-yest", yesterdayOld),
      ],
      [
        makeThread("thread-newest", t1),
        makeThread("thread-oldest-today", t3),
        makeThread("thread-pinned", t2, { pinnedAt: new Date(t2).toISOString() }),
        makeThread("thread-yest", yesterdayNew),
        makeThread("thread-archived", t1, { archivedAt: new Date(t1).toISOString() }),
        makeThread("thread-deleted", t1, { deletedAt: new Date(t1).toISOString() }),
        makeThread("thread-subagent", t1, {
          lineage: {
            parentThreadId: ThreadId.make("thread-newest"),
            relationshipToParent: "subagent",
            rootThreadId: ThreadId.make("thread-newest"),
          },
        }),
      ],
      now,
    );

    expect(sections.map((s) => s.title)).toEqual(["Pinned", "Today", "Yesterday"]);
    expect(sections[0]?.items.map((i) => i.key)).toEqual([
      "thread:env-1:thread-pinned",
      "friday:chat-pinned",
    ]);
    expect(sections[1]?.items.map((i) => i.key)).toEqual([
      "thread:env-1:thread-newest",
      "friday:chat-mid",
      "thread:env-1:thread-oldest-today",
    ]);
    expect(sections[2]?.items.map((i) => i.key)).toEqual([
      "thread:env-1:thread-yest",
      "friday:chat-yest",
    ]);
  });
});

describe("searchDrawerThreads", () => {
  it("matches active agent thread titles case-insensitively and excludes archived threads", () => {
    const newer = new Date(2026, 11, 7, 14, 0, 0).getTime();
    const older = new Date(2026, 11, 6, 14, 0, 0).getTime();

    const matches = searchDrawerThreads(
      [
        makeThread("older-hit", older, { title: "Refactor drawer navigation" }),
        makeThread("newer-hit", newer, { title: "Fix DRAWER layout bug" }),
        makeThread("archived-hit", newer, {
          title: "Old drawer cleanup",
          archivedAt: new Date(newer).toISOString(),
        }),
        makeThread("miss", newer, { title: "Update billing copy" }),
      ],
      "drawer",
    );

    expect(matches.map((t) => String(t.id))).toEqual(["newer-hit", "older-hit"]);
  });
});
