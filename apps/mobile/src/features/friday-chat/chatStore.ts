import {
  chatSummaryOf,
  normalizeChat,
  type Chat,
  type ChatSearchHit,
  type ChatSummary,
} from "./chatTypes";

export interface ChatStoreEntry {
  readonly summary: ChatSummary;
  readonly base: number | null;
  readonly dirty: boolean;
}

export interface ChatStorageAdapter {
  readText(name: string): string | null;
  writeText(name: string, content: string): void;
  deleteFile(name: string): void;
}

export function createMemoryChatStorage(): ChatStorageAdapter {
  const files = new Map<string, string>();
  return {
    readText: (name) => files.get(name) ?? null,
    writeText: (name, content) => {
      files.set(name, content);
    },
    deleteFile: (name) => {
      files.delete(name);
    },
  };
}

function foldText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function excerptAround(text: string, matchStart: number | null, matchLength = 0): string {
  const start = matchStart === null ? 0 : Math.max(0, matchStart - 30);
  const end = Math.min(text.length, Math.max(start + 80, (matchStart ?? 0) + matchLength));
  const piece = text.slice(start, end).replace(/\n/g, " ").trim();
  return `${start > 0 ? "..." : ""}${piece}${end < text.length ? "..." : ""}`;
}

export class ChatStore {
  readonly #storage: ChatStorageAdapter;
  #entries: Record<string, ChatStoreEntry> = {};

  constructor(storage: ChatStorageAdapter) {
    this.#storage = storage;
    const raw = storage.readText("index.json");
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Record<string, ChatStoreEntry>;
        if (parsed && typeof parsed === "object") {
          this.#entries = parsed;
        }
      } catch {}
    }
  }

  get entries(): Readonly<Record<string, ChatStoreEntry>> {
    return this.#entries;
  }

  get summaries(): ReadonlyArray<ChatSummary> {
    return Object.values(this.#entries)
      .map((e) => e.summary)
      .filter((s) => !s.archived)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated);
  }

  get archived(): ReadonlyArray<ChatSummary> {
    return Object.values(this.#entries)
      .map((e) => e.summary)
      .filter((s) => s.archived)
      .sort((a, b) => b.updated - a.updated);
  }

  chat(id: string): Chat | null {
    const raw = this.#storage.readText(`${id}.json`);
    if (!raw) return null;
    try {
      return normalizeChat(JSON.parse(raw) as Record<string, unknown>, id);
    } catch {
      return null;
    }
  }

  put(chat: Chat, base: number | null, dirty: boolean): void {
    this.#storage.writeText(`${chat.id}.json`, JSON.stringify(chat));
    this.#entries = {
      ...this.#entries,
      [chat.id]: {
        summary: chatSummaryOf(chat),
        base,
        dirty,
      },
    };
    this.#writeIndex();
  }

  list(summary: ChatSummary): void {
    const existing = this.#entries[summary.id];
    this.#entries = {
      ...this.#entries,
      [summary.id]: {
        summary,
        base: existing?.base ?? null,
        dirty: false,
      },
    };
    this.#writeIndex();
  }

  delete(id: string): void {
    this.#storage.deleteFile(`${id}.json`);
    const next = { ...this.#entries };
    delete next[id];
    this.#entries = next;
    this.#writeIndex();
  }

  search(query: string): ReadonlyArray<ChatSearchHit> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const needle = foldText(trimmed);
    const hits: ChatSearchHit[] = [];

    for (const summary of this.summaries) {
      const messages = this.chat(summary.id)?.messages ?? [];
      let matched = false;
      for (const message of messages) {
        const folded = foldText(message.text);
        const idx = folded.indexOf(needle);
        if (idx >= 0) {
          hits.push({
            id: `${summary.id}:${message.id}`,
            chat: summary.id,
            message: message.id,
            title: summary.title,
            excerpt: excerptAround(message.text, idx, trimmed.length),
            updated: summary.updated,
          });
          matched = true;
          break;
        }
      }
      if (matched) continue;
      const titleIdx = foldText(summary.title).indexOf(needle);
      if (titleIdx < 0) continue;
      const first = messages.find((m) => m.text.length > 0);
      const messageId = first?.id ?? "";
      hits.push({
        id: `${summary.id}:${messageId}`,
        chat: summary.id,
        message: messageId,
        title: summary.title,
        excerpt: first
          ? excerptAround(first.text, null)
          : excerptAround(summary.title, titleIdx, trimmed.length),
        updated: summary.updated,
      });
    }

    return hits;
  }

  #writeIndex(): void {
    this.#storage.writeText("index.json", JSON.stringify(this.#entries));
  }
}
