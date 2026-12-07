import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveThreadActivityTimestamp,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import { isListedThreadLineage } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import type { ChatSummary } from "./chatTypes";

export type DrawerThreadLike = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "title"
  | "archivedAt"
  | "deletedAt"
  | "lineage"
  | "pinnedAt"
  | "updatedAt"
  | "createdAt"
  | "latestUserMessageAt"
  | "latestRun"
>;

export type ChatHistoryItem<T extends DrawerThreadLike = EnvironmentThreadShell> =
  | {
      readonly kind: "friday";
      readonly key: string;
      readonly updatedMs: number;
      readonly pinned: boolean;
      readonly summary: ChatSummary;
    }
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly updatedMs: number;
      readonly pinned: boolean;
      readonly thread: T;
    };

export interface ChatHistorySection<T extends DrawerThreadLike = EnvironmentThreadShell> {
  readonly id: string;
  readonly title: string;
  readonly items: ReadonlyArray<ChatHistoryItem<T>>;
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

function foldSearchText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function isActiveDrawerThread(thread: DrawerThreadLike): boolean {
  return (
    thread.archivedAt === null && thread.deletedAt === null && isListedThreadLineage(thread.lineage)
  );
}

export function drawerThreadUpdatedMs(thread: DrawerThreadLike): number {
  return (
    toSortableTimestamp(resolveThreadActivityTimestamp(thread) ?? undefined) ??
    toSortableTimestamp(thread.createdAt) ??
    0
  );
}

export function searchDrawerThreads<T extends DrawerThreadLike>(
  threads: ReadonlyArray<T>,
  query: string,
): ReadonlyArray<T> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const needle = foldSearchText(trimmed);
  return threads
    .filter(
      (thread) => isActiveDrawerThread(thread) && foldSearchText(thread.title).includes(needle),
    )
    .sort((a, b) => drawerThreadUpdatedMs(b) - drawerThreadUpdatedMs(a));
}

export function groupChatHistorySections<T extends DrawerThreadLike = EnvironmentThreadShell>(
  summaries: ReadonlyArray<ChatSummary>,
  threads: ReadonlyArray<T> = [],
  now: Date = new Date(),
): ReadonlyArray<ChatHistorySection<T>> {
  const merged: ChatHistoryItem<T>[] = [
    ...summaries
      .filter((item) => !item.archived)
      .map((summary): ChatHistoryItem<T> => ({
        kind: "friday",
        key: `friday:${summary.id}`,
        updatedMs: summary.updated * 1000,
        pinned: summary.pinned,
        summary,
      })),
    ...threads.filter(isActiveDrawerThread).map((thread): ChatHistoryItem<T> => ({
      kind: "thread",
      key: `thread:${thread.environmentId}:${thread.id}`,
      updatedMs: drawerThreadUpdatedMs(thread),
      pinned: thread.pinnedAt !== null,
      thread,
    })),
  ];

  const pinned = merged.filter((item) => item.pinned).sort((a, b) => b.updatedMs - a.updatedMs);
  const unpinned = merged.filter((item) => !item.pinned).sort((a, b) => b.updatedMs - a.updatedMs);

  const sections: ChatHistorySection<T>[] = [];
  if (pinned.length > 0) {
    sections.push({ id: "pinned", title: m(msg("Pinned")), items: pinned });
  }

  const startOfToday = startOfLocalDayMs(now);
  const startOfYesterday = addLocalDaysMs(startOfToday, -1);
  const startOf7Days = addLocalDaysMs(startOfToday, -7);
  const startOf30Days = addLocalDaysMs(startOfToday, -30);

  const today: ChatHistoryItem<T>[] = [];
  const yesterday: ChatHistoryItem<T>[] = [];
  const prev7: ChatHistoryItem<T>[] = [];
  const prev30: ChatHistoryItem<T>[] = [];
  const monthOrder: string[] = [];
  const byMonth = new Map<string, ChatHistoryItem<T>[]>();

  for (const item of unpinned) {
    const ms = item.updatedMs;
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
