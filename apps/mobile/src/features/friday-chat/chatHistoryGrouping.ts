import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import type { ChatSummary } from "./chatTypes";

export interface ChatHistorySection {
  readonly id: string;
  readonly title: string;
  readonly items: ReadonlyArray<ChatSummary>;
}

function startOfLocalDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function addLocalDaysMs(dayStartMs: number, days: number): number {
  const date = new Date(dayStartMs);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

function formatMonthYear(date: Date): string {
  return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

export function groupChatHistorySections(
  summaries: ReadonlyArray<ChatSummary>,
  now: Date = new Date(),
): ReadonlyArray<ChatHistorySection> {
  const active = summaries.filter((item) => !item.archived);
  const pinned = active.filter((item) => item.pinned).sort((a, b) => b.updated - a.updated);
  const unpinned = active.filter((item) => !item.pinned).sort((a, b) => b.updated - a.updated);

  const sections: ChatHistorySection[] = [];
  if (pinned.length > 0) {
    sections.push({ id: "pinned", title: m(msg("Pinned")), items: pinned });
  }

  const startOfToday = startOfLocalDayMs(now);
  const startOfYesterday = addLocalDaysMs(startOfToday, -1);
  const startOf7Days = addLocalDaysMs(startOfToday, -7);
  const startOf30Days = addLocalDaysMs(startOfToday, -30);

  const today: ChatSummary[] = [];
  const yesterday: ChatSummary[] = [];
  const prev7: ChatSummary[] = [];
  const prev30: ChatSummary[] = [];
  const monthOrder: string[] = [];
  const byMonth = new Map<string, ChatSummary[]>();

  for (const item of unpinned) {
    const ms = item.updated * 1000;
    if (ms >= startOfToday) {
      today.push(item);
    } else if (ms >= startOfYesterday) {
      yesterday.push(item);
    } else if (ms >= startOf7Days) {
      prev7.push(item);
    } else if (ms >= startOf30Days) {
      prev30.push(item);
    } else {
      const label = formatMonthYear(new Date(ms));
      let bucket = byMonth.get(label);
      if (!bucket) {
        bucket = [];
        byMonth.set(label, bucket);
        monthOrder.push(label);
      }
      bucket.push(item);
    }
  }

  if (today.length > 0) sections.push({ id: "today", title: m(msg("Today")), items: today });
  if (yesterday.length > 0)
    sections.push({ id: "yesterday", title: m(msg("Yesterday")), items: yesterday });
  if (prev7.length > 0)
    sections.push({ id: "previous-7", title: m(msg("Previous 7 Days")), items: prev7 });
  if (prev30.length > 0)
    sections.push({ id: "previous-30", title: m(msg("Previous 30 Days")), items: prev30 });
  for (const month of monthOrder) {
    const items = byMonth.get(month);
    if (items && items.length > 0) {
      sections.push({ id: month, title: month, items });
    }
  }

  return sections;
}
