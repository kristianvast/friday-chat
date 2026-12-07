import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { publishTodayWidget } from "../../widgets/publishTodayWidget";
import type { ChatHttpError } from "../friday-chat/chatTypes";
import { getFridayContextClient } from "../friday-chat/fridayChatRuntime";

export type ContextTab = "today" | "memories" | "people" | "chronicle";

export type MemoryKind = "fact" | "preference" | "procedure" | "person";

export type ChroniclePeriod = "today" | "yesterday" | "this week" | "last week";

export interface TodayItem {
  readonly id: string;
  readonly text: string;
  readonly done: boolean;
}

export interface MemoryNote {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly text: string;
  readonly source: string;
  readonly collection: string;
  readonly file: string;
}

export interface ChronicleSummary {
  readonly id: string;
  readonly level: string;
  readonly dateMs: number | null;
  readonly text: string;
}

export type ContextFailure =
  | { readonly kind: "cloudOff" }
  | { readonly kind: "message"; readonly message: string };

export function mapContextFailure(error: unknown): ContextFailure {
  if (error instanceof Error) {
    const status = (error as ChatHttpError).status;
    if (status === 409) return { kind: "cloudOff" };
    if (status === 401)
      return { kind: "message", message: m(msg("Your sign-in ended. Sign in again.")) };
    return { kind: "message", message: error.message };
  }
  return { kind: "message", message: m(msg("Could not load context.")) };
}

export async function fetchTodayItems(): Promise<ReadonlyArray<TodayItem>> {
  const reply = await getFridayContextClient().tool("friday_today");
  const rows = Array.isArray(reply.today) ? reply.today : [];
  const open: TodayItem[] = [];
  const done: TodayItem[] = [];
  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx] as Record<string, unknown> | undefined;
    const text = typeof row?.text === "string" ? row.text.trim() : "";
    if (!text) continue;
    const id = typeof row?.id === "string" && row.id.length > 0 ? row.id : `${idx}-${text}`;
    const item = { id, text, done: row?.done === true };
    if (item.done) done.push(item);
    else open.push(item);
  }
  return [...open, ...done];
}

export async function fetchCoreMemory(): Promise<string> {
  const reply = await getFridayContextClient().tool("friday_core_memory");
  return typeof reply.core === "string" ? reply.core.trim() : "";
}

export async function recallMemoryNotes(query: string): Promise<ReadonlyArray<MemoryNote>> {
  const reply = await getFridayContextClient().tool("friday_recall", {
    query: query.trim() || "*",
    scope: "memory",
  });
  const rows = Array.isArray(reply.memories) ? reply.memories : [];
  const notes: MemoryNote[] = [];
  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx] as Record<string, unknown> | undefined;
    const text = typeof row?.text === "string" ? row.text.trim() : "";
    if (!text) continue;
    let id = `${idx}-${text}`;
    if (typeof row?.id === "string" && row.id.length > 0) id = row.id;
    else if (typeof row?.id === "number") id = String(row.id);
    const kind = (typeof row?.kind === "string" ? row.kind.trim() : "") || "fact";
    const field = (key: string) => {
      const value = row?.[key];
      return typeof value === "string" ? value.trim() : "";
    };
    notes.push({
      id,
      kind,
      title: field("title"),
      text,
      source: field("source"),
      collection: field("collection"),
      file: field("file"),
    });
  }
  return notes;
}

export async function rememberContextNote(text: string, kind: MemoryKind): Promise<void> {
  await getFridayContextClient().tool("friday_remember", {
    text: text.trim(),
    kind,
  });
}

const contextAtom = <A>(load: () => Promise<A>) =>
  Atom.make(Effect.tryPromise({ try: load, catch: mapContextFailure }));

export const todayItemsAtom = contextAtom(async () => {
  try {
    const items = await fetchTodayItems();
    void publishTodayWidget({ kind: "items", items });
    return items;
  } catch (error) {
    void publishTodayWidget({ kind: "unavailable" });
    throw error;
  }
});

export const coreMemoryAtom = contextAtom(fetchCoreMemory);

export const memoryNotesAtom = Atom.family((query: string) =>
  contextAtom(() => recallMemoryNotes(query)),
);

export const chronicleAtom = Atom.family((period: ChroniclePeriod) =>
  contextAtom(() => fetchChronicleSummaries(period)),
);

export function contextFailureOf(
  result: AsyncResult.AsyncResult<unknown, ContextFailure>,
): ContextFailure | null {
  if (!AsyncResult.isFailure(result)) return null;
  const error = Cause.squash(result.cause);
  return typeof error === "object" && error !== null && "kind" in error
    ? (error as ContextFailure)
    : mapContextFailure(error);
}

export async function fetchChronicleSummaries(
  period: ChroniclePeriod,
): Promise<ReadonlyArray<ChronicleSummary>> {
  const reply = await getFridayContextClient().tool("friday_chronicle", { period });
  const rows = Array.isArray(reply.summaries) ? reply.summaries : [];
  const out: ChronicleSummary[] = [];
  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx] as Record<string, unknown> | undefined;
    const text = typeof row?.summary_text === "string" ? row.summary_text.trim() : "";
    if (!text) continue;
    const level = typeof row?.level === "string" ? row.level.trim() : "day";
    const key = typeof row?.period_key === "number" ? row.period_key : null;
    out.push({
      id: `${level}-${key !== null ? Math.trunc(key) : idx}-${idx}`,
      level,
      dateMs: key !== null ? key * 1000 : null,
      text,
    });
  }
  return out;
}
