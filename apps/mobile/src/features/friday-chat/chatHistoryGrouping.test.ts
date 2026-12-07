import { describe, expect, it } from "vite-plus/test";

import { groupChatHistorySections } from "./chatHistoryGrouping";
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
    expect(sections[0]?.items.map((i) => i.id)).toEqual(["pinned"]);
    expect(sections[1]?.items.map((i) => i.id)).toEqual(["today"]);
  });
});
