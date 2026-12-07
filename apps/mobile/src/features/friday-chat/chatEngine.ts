import {
  ASK_QUESTION_DECLARATION,
  CREATE_IMAGE_DECLARATION,
  FRIDAY_FORMATS_PROMPT,
  FRIDAY_IMAGE_MODEL,
  FRIDAY_TOOL_REPLIES,
  SHOW_SAVED_DECLARATION,
} from "@t3tools/shared/fridayChatTools";
import { fromBase64, toBase64 } from "@exodus/bytes/base64.js";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { ChatStore, type ChatStorageAdapter } from "./chatStore";
import {
  chatModelForMode,
  createChatError,
  createEmptyChat,
  createMessage,
  createUuid,
  deduplicatedSourcesAndCitations,
  isChatConflictError,
  keepingImagesOf,
  mergeChats,
  type Chat,
  type ChatAgentDispatch,
  type ChatCitation,
  type ChatFile,
  type ChatMessage,
  type ChatMode,
  type ChatQuestion,
  type ChatQuestionAnswer,
  type ChatQuestionOption,
  type ChatSavedFile,
  type ChatSearchHit,
  type ChatSource,
  type ChatSummary,
  type ChatTools,
  type PendingChatQuestion,
  type TurnTransport,
} from "./chatTypes";
import { SAVED_FILE_ID, type ContextClient, type PreviewClient } from "./contextClient";

const searchingLabel = () => m(msg("Searching the web"));

type QuestionResolution =
  | {
      readonly kind: "answered";
      readonly answers: Record<string, ChatQuestionAnswer>;
      readonly text: string;
    }
  | { readonly kind: "cancelled" };

export interface ChatEngineSnapshot {
  readonly summaries: ReadonlyArray<ChatSummary>;
  readonly archived: ReadonlyArray<ChatSummary>;
  readonly chat: Chat;
  readonly replying: boolean;
  readonly action: string;
  readonly pendingQuestion: PendingChatQuestion | null;
  readonly failure: string | null;
  readonly mode: ChatMode;
  readonly replyID: string | null;
}

export interface ChatEngineOptions {
  readonly storage: ChatStorageAdapter;
  readonly turns: TurnTransport;
  readonly tools: ChatTools;
  readonly context: () => ContextClient | null;
  readonly persona: () => string;
  readonly model?: string;
  readonly previews?: PreviewClient | null;
  readonly initialMode?: ChatMode;
  readonly flushIntervalMs?: number;
  readonly onModeChange?: (mode: ChatMode) => void;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function asVariant(message: ChatMessage): ChatMessage {
  return {
    ...message,
    id: createUuid(),
    versions: [],
    version: 0,
  };
}

function showVariant(target: ChatMessage, variant: ChatMessage): ChatMessage {
  return {
    ...target,
    text: variant.text,
    actions: variant.actions,
    images: variant.images,
    thought: variant.thought,
    thoughtSeconds: variant.thoughtSeconds,
    queries: variant.queries,
    sources: variant.sources,
    citations: variant.citations,
    feedback: variant.feedback,
    mode: variant.mode,
  };
}

function mirrorCurrentVersion(message: ChatMessage): ChatMessage {
  if (message.version < 0 || message.version >= message.versions.length) return message;
  const versions = [...message.versions];
  const existingId = versions[message.version]!.id;
  versions[message.version] = { ...asVariant(message), id: existingId };
  return { ...message, versions };
}

function parseGrounding(meta: Record<string, unknown>, offset: number) {
  const queries = Array.isArray(meta.webSearchQueries)
    ? meta.webSearchQueries.filter((q): q is string => typeof q === "string")
    : [];
  const sources: ChatSource[] = [];
  const position = new Map<number, number>();
  const chunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
  for (let idx = 0; idx < chunks.length; idx += 1) {
    const chunk = chunks[idx] as Record<string, unknown> | undefined;
    const web =
      typeof chunk?.web === "object" && chunk.web !== null
        ? (chunk.web as Record<string, unknown>)
        : undefined;
    const uri = typeof web?.uri === "string" ? web.uri : null;
    if (!uri) continue;
    let fallbackHost = uri;
    try {
      fallbackHost = new URL(uri).hostname || uri;
    } catch {}
    const title = typeof web?.title === "string" && web.title.length > 0 ? web.title : fallbackHost;
    position.set(idx, offset + sources.length);
    sources.push({ url: uri, title, site: title });
  }
  const citations: ChatCitation[] = [];
  const supports = Array.isArray(meta.groundingSupports) ? meta.groundingSupports : [];
  for (const rawSupport of supports) {
    const support = rawSupport as Record<string, unknown> | undefined;
    const segment =
      typeof support?.segment === "object" && support.segment !== null
        ? (support.segment as Record<string, unknown>)
        : undefined;
    const text = typeof segment?.text === "string" ? segment.text : "";
    if (!text) continue;
    const indices = Array.isArray(support?.groundingChunkIndices)
      ? support.groundingChunkIndices
      : [];
    const cited: number[] = [];
    for (const rawIdx of indices) {
      if (typeof rawIdx === "number") {
        const mapped = position.get(rawIdx);
        if (mapped !== undefined) cited.push(mapped);
      }
    }
    if (cited.length > 0) citations.push({ text, sources: cited });
  }
  return { queries, sources, citations };
}

export class ChatEngine {
  readonly #turns: TurnTransport;
  readonly #remote: () => ContextClient | null;
  readonly #tools: ChatTools;
  readonly #persona: () => string;
  readonly #model?: string;
  readonly #previews?: PreviewClient | null;
  readonly #flushIntervalMs: number;
  readonly #onModeChange?: (mode: ChatMode) => void;
  readonly #store: ChatStore;

  #snapshot: ChatEngineSnapshot;
  #listeners = new Set<() => void>();
  #abortController: AbortController | null = null;
  #workPromise: Promise<void> | null = null;
  #questionResolver: ((resolution: QuestionResolution) => void) | null = null;
  #pendingText = "";
  #pendingThought = "";
  #thinkingSince: number | null = null;
  #flushTimer: ReturnType<typeof setTimeout> | null = null;
  #queued = false;
  #fresh = false;

  onQuestionPresented?: (pending: PendingChatQuestion) => void;

  constructor(options: ChatEngineOptions) {
    this.#turns = options.turns;
    this.#remote = options.context;
    this.#tools = options.tools;
    this.#persona = options.persona;
    this.#model = options.model;
    this.#previews = options.previews;
    this.#flushIntervalMs = options.flushIntervalMs ?? 40;
    this.#onModeChange = options.onModeChange;
    this.#store = new ChatStore(options.storage);
    this.#snapshot = {
      summaries: this.#store.summaries,
      archived: this.#store.archived,
      chat: createEmptyChat(),
      replying: false,
      action: "",
      pendingQuestion: null,
      failure: null,
      mode: options.initialMode ?? "thinking",
      replyID: null,
    };
  }

  getSnapshot = (): ChatEngineSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  get currentWork(): Promise<void> {
    return this.#workPromise ?? Promise.resolve();
  }

  #emit(patch: Partial<ChatEngineSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }

  #relist(): void {
    this.#emit({
      summaries: this.#store.summaries,
      archived: this.#store.archived,
    });
  }

  setMode(mode: ChatMode): void {
    if (this.#snapshot.mode === mode) return;
    this.#emit({ mode });
    this.#onModeChange?.(mode);
  }

  appendUserMessage(
    rawText: string,
    options?: {
      readonly agentDispatch?: ChatAgentDispatch;
    },
  ): ChatMessage | null {
    const text = rawText.trim();
    if (!text) return null;
    const userMsg = createMessage("user", text, {
      agentDispatch: options?.agentDispatch,
    });
    const current = this.#snapshot.chat;
    const title = current.title.length > 0 ? current.title : text.slice(0, 60);
    const updatedChat: Chat = {
      ...current,
      title,
      updated: Date.now() / 1000,
      messages: [...current.messages, userMsg],
    };
    this.#store.put(updatedChat, this.#store.entries[updatedChat.id]?.base ?? null, true);
    this.#emit({ chat: updatedChat });
    this.#relist();
    return userMsg;
  }

  updateMessageAgentDispatch(id: string, dispatch: ChatAgentDispatch, chatId?: string): void {
    const targetChatId = chatId ?? this.#snapshot.chat.id;
    const isCurrent = targetChatId === this.#snapshot.chat.id;
    const targetChat = isCurrent ? this.#snapshot.chat : this.#store.chat(targetChatId);
    if (!targetChat) return;
    const index = targetChat.messages.findIndex((m) => m.id === id);
    if (index < 0) return;
    const next = [...targetChat.messages];
    next[index] = { ...targetChat.messages[index]!, agentDispatch: dispatch };
    const updatedChat: Chat = {
      ...targetChat,
      messages: next,
      updated: Date.now() / 1000,
    };
    this.#store.put(updatedChat, this.#store.entries[updatedChat.id]?.base ?? null, true);
    if (isCurrent) {
      this.#emit({ chat: updatedChat });
    }
    this.#relist();
  }

  listUnpairedAgentDispatches(): ReadonlyArray<{
    readonly chatId: string;
    readonly chatMessageId: string;
    readonly text: string;
    readonly mode: "casual" | "complex";
  }> {
    const results: Array<{
      readonly chatId: string;
      readonly chatMessageId: string;
      readonly text: string;
      readonly mode: "casual" | "complex";
    }> = [];
    const visitedChatIds = new Set<string>();

    const collectFromChat = (chat: Chat) => {
      if (visitedChatIds.has(chat.id)) return;
      visitedChatIds.add(chat.id);
      for (const message of chat.messages) {
        const dispatch = message.agentDispatch;
        if (
          message.role === "user" &&
          dispatch &&
          (!dispatch.environmentId || !dispatch.threadId) &&
          message.text.trim().length > 0
        ) {
          results.push({
            chatId: chat.id,
            chatMessageId: message.id,
            text: message.text,
            mode: dispatch.mode,
          });
        }
      }
    };

    collectFromChat(this.#snapshot.chat);
    for (const id of Object.keys(this.#store.entries)) {
      if (visitedChatIds.has(id)) continue;
      const stored = this.#store.chat(id);
      if (stored) collectFromChat(stored);
    }

    return results;
  }

  send(
    rawText: string,
    images: ReadonlyArray<string> = [],
    files: ReadonlyArray<ChatFile> = [],
  ): void {
    const text = rawText.trim();
    if (!text && images.length === 0 && files.length === 0) return;

    const userMsg = createMessage("user", text, { images, files });
    const current = this.#snapshot.chat;
    const title =
      current.title.length > 0 ? current.title : (text || files[0]?.name || "Photo").slice(0, 60);
    this.#emit({
      chat: {
        ...current,
        title,
        messages: [...current.messages, userMsg],
      },
    });
    if (this.#snapshot.replying) {
      this.#queued = true;
      return;
    }
    this.#answer();
  }

  regenerate(id: string): void {
    if (this.#snapshot.replying) return;
    const messages = this.#snapshot.chat.messages;
    const index = messages.findIndex((m) => m.id === id && m.role === "friday");
    if (index < 0) return;
    let target = messages[index]!;
    if (target.versions.length === 0) {
      target = { ...target, versions: [asVariant(target)] };
    }
    target = showVariant(target, createMessage("friday", ""));
    this.#emit({
      chat: {
        ...this.#snapshot.chat,
        messages: [...messages.slice(0, index), target],
      },
    });
    this.#start(index);
  }

  edit(id: string, to: string): void {
    const text = to.trim();
    if (this.#snapshot.replying) return;
    const messages = this.#snapshot.chat.messages;
    const index = messages.findIndex((m) => m.id === id && m.role === "user");
    if (index < 0) return;
    const target = messages[index]!;
    if (!text && target.images.length === 0 && target.files.length === 0) return;
    const updated = { ...target, text };
    this.#emit({
      chat: {
        ...this.#snapshot.chat,
        messages: [...messages.slice(0, index), updated],
      },
    });
    this.#answer();
  }

  showVersion(id: string, index: number): void {
    const messages = this.#snapshot.chat.messages;
    const pos = messages.findIndex((m) => m.id === id);
    if (pos < 0) return;
    const target = messages[pos]!;
    if (index < 0 || index >= target.versions.length) return;
    if (this.#snapshot.replying && id === this.#snapshot.replyID) return;
    const next = [...messages];
    next[pos] = { ...showVariant(target, target.versions[index]!), version: index };
    this.#emit({ chat: { ...this.#snapshot.chat, messages: next } });
    this.#saveCurrent();
  }

  rate(id: string, value: number): void {
    const messages = this.#snapshot.chat.messages;
    const pos = messages.findIndex((m) => m.id === id && m.role === "friday");
    if (pos < 0) return;
    const clamped = Math.max(-1, Math.min(1, value));
    const next = [...messages];
    next[pos] = mirrorCurrentVersion({ ...messages[pos]!, feedback: clamped });
    this.#emit({ chat: { ...this.#snapshot.chat, messages: next } });
    this.#saveCurrent();
  }

  async rename(id: string, rawTitle: string): Promise<void> {
    const title = rawTitle.trim().slice(0, 60);
    if (!title) return;
    await this.#change(id, (chat) => ({ ...chat, title }));
  }

  async pin(id: string, pinned: boolean): Promise<void> {
    await this.#change(id, (chat) => ({ ...chat, pinned }));
  }

  async archive(id: string, archived: boolean): Promise<void> {
    await this.#change(id, (chat) => ({ ...chat, archived }));
    if (archived && this.#snapshot.chat.id === id && !this.#snapshot.replying) {
      this.#emit({ chat: createEmptyChat() });
    }
  }

  search(query: string): ReadonlyArray<ChatSearchHit> {
    return this.#store.search(query);
  }

  stop(): void {
    this.#queued = false;
    this.cancelQuestion();
    this.#abortController?.abort();
  }

  newChat(): void {
    this.#emit({ failure: null });
    this.cancelQuestion();
    if (this.#snapshot.replying) {
      this.#fresh = true;
      this.stop();
    } else {
      this.#emit({ chat: createEmptyChat() });
    }
  }

  submitQuestionAnswer(answers: Record<string, ChatQuestionAnswer>, text = ""): void {
    this.#finishQuestion({ kind: "answered", answers, text });
  }

  cancelQuestion(): void {
    this.#finishQuestion({ kind: "cancelled" });
  }

  #finishQuestion(resolution: QuestionResolution): void {
    if (this.#snapshot.pendingQuestion !== null) {
      this.#emit({ pendingQuestion: null });
    }
    const resolver = this.#questionResolver;
    this.#questionResolver = null;
    resolver?.(resolution);
  }

  async open(id: string): Promise<void> {
    if (this.#snapshot.replying || id === this.#snapshot.chat.id) return;
    this.#emit({ failure: null });
    const local = this.#store.chat(id);
    let opened = local ?? createEmptyChat(id);
    if (!local) {
      const summary = this.#store.entries[id]?.summary;
      if (summary) {
        opened = {
          ...opened,
          title: summary.title,
          updated: summary.updated,
          pinned: summary.pinned,
          archived: summary.archived,
        };
      }
    }
    this.#emit({ chat: opened });
    const context = this.#remote();
    if (!context) return;
    let remote: Chat | null = null;
    try {
      remote = await context.chat(id);
    } catch {
      return;
    }
    if (this.#snapshot.chat.id !== id || this.#snapshot.replying) return;
    const entry = this.#store.entries[id];
    if (entry?.dirty && local) {
      const merged = mergeChats(local, remote);
      this.#store.put(merged, remote.updated, true);
      this.#emit({ chat: merged });
      await this.#push(merged);
    } else if (!local || remote.updated !== entry?.base) {
      const adopted = keepingImagesOf(remote, local);
      this.#store.put(adopted, remote.updated, false);
      this.#emit({ chat: adopted });
      this.#relist();
    }
  }

  async record(messages: ReadonlyArray<ChatMessage>, title: string): Promise<void> {
    if (messages.length === 0) return;
    const recorded: Chat = {
      ...createEmptyChat(),
      title: title.slice(0, 60),
      messages: [...messages],
      updated: Date.now() / 1000,
    };
    this.#store.put(recorded, null, true);
    this.#relist();
    if (!this.#snapshot.replying) {
      this.#emit({ chat: recorded });
    }
    await this.#push(recorded);
  }

  async delete(id: string): Promise<void> {
    this.#store.delete(id);
    this.#relist();
    if (this.#snapshot.chat.id === id) this.newChat();
    try {
      await this.#remote()?.delete(id);
    } catch {}
  }

  async refresh(): Promise<void> {
    const context = this.#remote();
    if (!context) return;
    let remote: ReadonlyArray<ChatSummary>;
    try {
      remote = await context.chats();
    } catch {
      return;
    }
    const listed = new Set(remote.map((s) => s.id));
    for (const summary of remote) {
      const entry = this.#store.entries[summary.id];
      if (!entry || (!entry.dirty && JSON.stringify(entry.summary) !== JSON.stringify(summary))) {
        this.#store.list(summary);
      }
    }
    for (const [id, entry] of Object.entries(this.#store.entries)) {
      if (!listed.has(id)) {
        if (entry.dirty) {
          const unsent = this.#store.chat(id);
          if (unsent) await this.#push(unsent);
        } else if (id !== this.#snapshot.chat.id) {
          this.#store.delete(id);
        }
      }
    }
    for (const [id, entry] of Object.entries(this.#store.entries)) {
      if (entry.dirty && listed.has(id)) {
        const unsent = this.#store.chat(id);
        if (unsent) await this.#push(unsent);
      }
    }
    this.#relist();
  }

  #answer(): void {
    const current = this.#snapshot.chat;
    const nextMessages = [...current.messages, createMessage("friday", "")];
    this.#emit({ chat: { ...current, messages: nextMessages } });
    this.#start(nextMessages.length - 1);
  }

  #start(index: number): void {
    const mode = this.#snapshot.mode;
    const messages = [...this.#snapshot.chat.messages];
    const target = { ...messages[index]!, mode };
    messages[index] = target;
    this.#emit({
      failure: null,
      replying: true,
      replyID: target.id,
      chat: { ...this.#snapshot.chat, messages },
    });
    const controller = new AbortController();
    this.#abortController = controller;
    this.#workPromise = this.#reply(index, mode, controller.signal);
  }

  async #saveAttachments(index: number): Promise<void> {
    const context = this.#remote();
    let at = index - 1;
    while (at >= 0 && this.#snapshot.chat.messages[at]!.role !== "user") at -= 1;
    const message = at >= 0 ? this.#snapshot.chat.messages[at]! : null;
    if (!context || !message || message.saved !== undefined) return;
    const pending = [
      ...message.images.map((data) => ({ data, mime: "image/jpeg" })),
      ...message.files
        .filter((f) => f.data.length > 0)
        .map((f) => ({ data: f.data, mime: f.mime })),
    ];
    if (pending.length === 0) return;
    const saved: ChatSavedFile[] = [];
    for (const item of pending) {
      try {
        saved.push({ id: await context.upload(fromBase64(item.data), item.mime), mime: item.mime });
      } catch (error) {
        console.warn("[friday-chat] could not upload an attachment to Cloud Context", error);
      }
    }
    const messages = this.#snapshot.chat.messages.map((m) =>
      m.id === message.id ? { ...m, saved } : m,
    );
    this.#emit({ chat: { ...this.#snapshot.chat, messages } });
  }

  async #showSaved(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = typeof args.file === "string" ? args.file.trim() : "";
    const context = this.#remote();
    if (!context || !SAVED_FILE_ID.test(id)) {
      return { status: "error", message: FRIDAY_TOOL_REPLIES.savedMissing };
    }
    try {
      const { mime, bytes } = await context.file(id);
      const name = (typeof args.name === "string" ? args.name.trim() : "") || id.slice(5, 13);
      const file: ChatFile = { id, name, mime, size: bytes.byteLength, data: toBase64(bytes) };
      this.#updateReply((reply) =>
        reply.files.some((f) => f.id === id) ? reply : { ...reply, files: [...reply.files, file] },
      );
      return { status: "ok", message: FRIDAY_TOOL_REPLIES.savedShown };
    } catch (error) {
      return {
        status: "error",
        message: error instanceof Error ? error.message : FRIDAY_TOOL_REPLIES.toolFailed,
      };
    }
  }

  #saveCurrent(): void {
    const updated: Chat = { ...this.#snapshot.chat, updated: Date.now() / 1000 };
    this.#store.put(updated, this.#store.entries[updated.id]?.base ?? null, true);
    this.#emit({ chat: updated });
    this.#relist();
    if (!this.#snapshot.replying) {
      void this.#push(updated);
    }
  }

  async #change(id: string, apply: (chat: Chat) => Chat): Promise<void> {
    let target: Chat | null = null;
    let base = this.#store.entries[id]?.base ?? null;
    if (this.#snapshot.chat.id === id) {
      target = this.#snapshot.chat;
    } else {
      target = this.#store.chat(id);
      if (!target) {
        try {
          target = (await this.#remote()?.chat(id)) ?? null;
          if (target) base = base ?? target.updated;
        } catch {
          return;
        }
      }
    }
    if (!target) return;
    if (this.#snapshot.chat.id === id) target = this.#snapshot.chat;
    const updated: Chat = { ...apply(target), updated: Date.now() / 1000 };
    this.#store.put(updated, base, true);
    if (this.#snapshot.chat.id === id) {
      this.#emit({ chat: updated });
    }
    this.#relist();
    if (!(this.#snapshot.replying && this.#snapshot.chat.id === id)) {
      await this.#push(updated);
    }
  }

  #toContent(message: ChatMessage): Record<string, unknown> {
    const parts: Array<Record<string, unknown>> = [];
    for (const img of message.images) {
      parts.push({ inlineData: { mimeType: "image/jpeg", data: img } });
    }
    for (const file of message.files) {
      if (file.data.length > 0) {
        parts.push({ inlineData: { mimeType: file.mime, data: file.data } });
      }
    }
    for (const file of message.saved ?? []) {
      parts.push({ text: FRIDAY_TOOL_REPLIES.savedAttachment(file.mime, file.id) });
    }
    if (message.text.length > 0) {
      parts.push({ text: message.text });
    }
    return {
      role: message.role === "user" ? "user" : "model",
      parts,
    };
  }

  #buildRequest(
    contents: ReadonlyArray<Record<string, unknown>>,
    declarations: ReadonlyArray<Record<string, unknown>>,
    mode: ChatMode,
  ): Record<string, unknown> {
    const thinking: Record<string, unknown> = {
      thinkingLevel: mode === "fast" ? "low" : "high",
    };
    if (mode === "thinking") thinking.includeThoughts = true;
    return {
      systemInstruction: { parts: [{ text: `${this.#persona()}\n\n${FRIDAY_FORMATS_PROMPT}` }] },
      contents,
      generationConfig: { thinkingConfig: thinking },
      tools: [{ googleSearch: {} }, { functionDeclarations: declarations }],
      toolConfig: { includeServerSideToolInvocations: true },
    };
  }

  #updateReply(apply: (msg: ChatMessage) => ChatMessage): void {
    const replyID = this.#snapshot.replyID;
    if (!replyID) return;
    const messages = this.#snapshot.chat.messages;
    let index = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]!.id === replyID) {
        index = i;
        break;
      }
    }
    if (index < 0) return;
    const next = [...messages];
    next[index] = apply(messages[index]!);
    this.#emit({ chat: { ...this.#snapshot.chat, messages: next } });
  }

  #note(label: string): void {
    this.#emit({ action: label });
    this.#updateReply((msg) =>
      msg.actions[msg.actions.length - 1] === label
        ? msg
        : { ...msg, actions: [...msg.actions, label] },
    );
  }

  #write(piece: string, thought = false): void {
    if (thought) this.#pendingThought += piece;
    else this.#pendingText += piece;
    if (this.#flushTimer !== null) return;
    if (this.#flushIntervalMs <= 0) {
      this.#flush();
      return;
    }
    this.#flushTimer = setTimeout(() => {
      this.#flush();
    }, this.#flushIntervalMs);
  }

  #flush(): void {
    if (this.#flushTimer !== null) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = null;
    }
    const text = this.#pendingText;
    const thought = this.#pendingThought;
    this.#pendingText = "";
    this.#pendingThought = "";
    if (!text && !thought) return;
    this.#updateReply((msg) => ({
      ...msg,
      text: msg.text + text,
      thought: msg.thought + thought,
    }));
  }

  #receivePart(part: Record<string, unknown>): void {
    if (part.toolCall !== undefined) {
      this.#note(searchingLabel());
    }
    const piece = typeof part.text === "string" ? part.text : "";
    if (!piece) return;
    if (part.thought === true) {
      if (this.#thinkingSince === null) this.#thinkingSince = Date.now();
      this.#write(piece, true);
      return;
    }
    if (this.#thinkingSince !== null) {
      const elapsed = (Date.now() - this.#thinkingSince) / 1000;
      this.#updateReply((msg) =>
        msg.thoughtSeconds === undefined ? { ...msg, thoughtSeconds: elapsed } : msg,
      );
    }
    if (this.#snapshot.action !== "") this.#emit({ action: "" });
    this.#write(piece, false);
  }

  #applyGrounding(meta: Record<string, unknown>): void {
    const replyID = this.#snapshot.replyID;
    const currentMsg = this.#snapshot.chat.messages.find((m) => m.id === replyID);
    const offset = currentMsg?.sources.length ?? 0;
    const found = parseGrounding(meta, offset);
    if (found.queries.length > 0 && !currentMsg?.actions.includes(searchingLabel())) {
      this.#note(searchingLabel());
    }
    this.#updateReply((msg) => {
      const queries = [...msg.queries, ...found.queries.filter((q) => !msg.queries.includes(q))];
      const clean = deduplicatedSourcesAndCitations(
        [...msg.sources, ...found.sources],
        [...msg.citations, ...found.citations],
      );
      return {
        ...msg,
        queries,
        sources: clean.sources,
        citations: clean.citations,
      };
    });
  }

  async #createImage(prompt: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    const body: Record<string, unknown> = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
    };
    const made: string[] = [];
    try {
      for await (const chunk of this.#turns.events(FRIDAY_IMAGE_MODEL, body, signal)) {
        if (chunk.error && typeof chunk.error === "object") {
          const msg = (chunk.error as Record<string, unknown>).message;
          throw createChatError(typeof msg === "string" ? msg : "The image failed");
        }
        const candidates = Array.isArray(chunk.candidates) ? chunk.candidates : [];
        const first = candidates[0] as Record<string, unknown> | undefined;
        const content = first?.content as Record<string, unknown> | undefined;
        const parts = Array.isArray(content?.parts) ? content.parts : [];
        for (const rawPart of parts) {
          const part = rawPart as Record<string, unknown>;
          const inlineData = part.inlineData as Record<string, unknown> | undefined;
          if (typeof inlineData?.data === "string" && inlineData.data.length > 0) {
            made.push(inlineData.data);
          }
        }
      }
    } catch (error) {
      if (signal.aborted || isAbortError(error)) throw error;
      return {
        status: "error",
        message: error instanceof Error ? error.message : FRIDAY_TOOL_REPLIES.imageFailed,
      };
    }
    if (made.length === 0) {
      return {
        status: "error",
        message: FRIDAY_TOOL_REPLIES.noImage,
      };
    }
    this.#updateReply((msg) => ({ ...msg, images: [...msg.images, ...made] }));
    return {
      status: "ok",
      message: FRIDAY_TOOL_REPLIES.imagesCreated(made.length),
    };
  }

  async #askQuestion(
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const rawQuestions = Array.isArray(args.questions) ? args.questions : [];
    const parsed: ChatQuestion[] = [];
    for (let i = 0; i < rawQuestions.length; i += 1) {
      const item = rawQuestions[i] as Record<string, unknown> | undefined;
      const text = typeof item?.question === "string" ? item.question.trim() : "";
      if (!text) continue;
      const idRaw = typeof item?.id === "string" ? item.id.trim() : "";
      const header = typeof item?.header === "string" ? item.header : "";
      const multiSelect = item?.multi_select === true || item?.multiSelect === true;
      const rawOptions = Array.isArray(item?.options) ? item.options : [];
      const options: ChatQuestionOption[] = [];
      for (const rawOpt of rawOptions) {
        const opt = rawOpt as Record<string, unknown> | undefined;
        const label = typeof opt?.label === "string" ? opt.label.trim() : "";
        if (!label) continue;
        options.push({
          label,
          description: typeof opt?.description === "string" ? opt.description : "",
        });
      }
      parsed.push({
        id: idRaw || `q${i + 1}`,
        header,
        question: text,
        options,
        multiSelect,
      });
    }
    if (parsed.length === 0) {
      return { status: "error", message: FRIDAY_TOOL_REPLIES.noQuestions };
    }
    this.#finishQuestion({ kind: "cancelled" });
    if (signal.aborted) return { status: "cancelled" };

    const pending: PendingChatQuestion = {
      id: createUuid(),
      title: typeof args.title === "string" ? args.title : "",
      questions: parsed,
    };

    const resolution = await new Promise<QuestionResolution>((resolve) => {
      const onAbort = () => {
        this.#finishQuestion({ kind: "cancelled" });
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.#questionResolver = (res) => {
        signal.removeEventListener("abort", onAbort);
        resolve(res);
      };
      this.#emit({ pendingQuestion: pending });
      this.onQuestionPresented?.(pending);
    });

    if (resolution.kind === "cancelled") return { status: "cancelled" };
    return {
      status: "answered",
      answers: resolution.answers,
      text: resolution.text,
    };
  }

  async #reply(replyIndex: number, mode: ChatMode, signal: AbortSignal): Promise<void> {
    this.#thinkingSince = null;
    try {
      await this.#saveAttachments(replyIndex);
      const contents = this.#snapshot.chat.messages
        .slice(0, replyIndex)
        .map((m) => this.#toContent(m))
        .filter((c) => (c.parts as unknown[]).length > 0);
      const toolDecls = await this.#tools.declarations();
      const declarations = [
        ...toolDecls,
        CREATE_IMAGE_DECLARATION,
        ASK_QUESTION_DECLARATION,
        ...(this.#remote() ? [SHOW_SAVED_DECLARATION] : []),
      ];
      for (let round = 0; round < 8; round += 1) {
        const body = this.#buildRequest(contents, declarations, mode);
        const parts: Array<Record<string, unknown>> = [];
        const grounding: Record<string, unknown> = {};
        for await (const chunk of this.#turns.events(
          this.#model ?? chatModelForMode(mode),
          body,
          signal,
        )) {
          if (chunk.error && typeof chunk.error === "object") {
            const msg = (chunk.error as Record<string, unknown>).message;
            throw createChatError(typeof msg === "string" ? msg : "The reply failed");
          }
          const candidates = Array.isArray(chunk.candidates) ? chunk.candidates : [];
          const candidate = candidates[0] as Record<string, unknown> | undefined;
          const meta =
            typeof candidate?.groundingMetadata === "object" && candidate.groundingMetadata !== null
              ? (candidate.groundingMetadata as Record<string, unknown>)
              : null;
          if (meta && Object.keys(meta).length > 0) {
            Object.assign(grounding, meta);
            if (Array.isArray(meta.webSearchQueries) && meta.webSearchQueries.length > 0) {
              this.#note(searchingLabel());
            }
          }
          const content = candidate?.content as Record<string, unknown> | undefined;
          const newParts = Array.isArray(content?.parts)
            ? (content.parts as Array<Record<string, unknown>>)
            : [];
          for (const part of newParts) {
            parts.push(part);
            this.#receivePart(part);
          }
        }
        this.#flush();
        if (Object.keys(grounding).length > 0) this.#applyGrounding(grounding);
        if (parts.length === 0) throw createChatError("Friday returned no answer");

        contents.push({ role: "model", parts });
        const calls = parts
          .map((p) => p.functionCall)
          .filter((fc): fc is Record<string, unknown> => typeof fc === "object" && fc !== null);
        if (calls.length === 0) break;

        const responses: Array<Record<string, unknown>> = [];
        for (const call of calls) {
          if (signal.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
          const name = typeof call.name === "string" ? call.name : "";
          const args =
            typeof call.args === "object" && call.args !== null
              ? (call.args as Record<string, unknown>)
              : {};
          let result: Record<string, unknown>;
          if (name === "create_image") {
            this.#note(m(msg("Creating image")));
            result = await this.#createImage(
              typeof args.prompt === "string" ? args.prompt : "",
              signal,
            );
          } else if (name === "ask_question") {
            this.#note(m(msg("Waiting for your answer")));
            result = await this.#askQuestion(args, signal);
          } else if (name === "show_saved") {
            this.#note(m(msg("Finding what you saved")));
            result = await this.#showSaved(args);
          } else {
            this.#note(this.#tools.label(name, args));
            result = await this.#tools.run(name, args);
          }
          if (signal.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
          const response: Record<string, unknown> = { name, response: result };
          if (call.id !== undefined) response.id = call.id;
          responses.push({ functionResponse: response });
        }
        contents.push({ role: "user", parts: responses });
        this.#emit({ action: "" });
        const replyMsg = this.#snapshot.chat.messages.find((m) => m.id === this.#snapshot.replyID);
        if (replyMsg && replyMsg.text.length > 0) {
          this.#write("\n\n");
        }
      }
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) {
        this.#emit({
          failure: error instanceof Error ? error.message : "Friday could not answer.",
        });
      }
    }

    this.#finishQuestion({ kind: "cancelled" });
    this.#flush();

    const chatID = this.#snapshot.chat.id;
    const messageID = this.#snapshot.replyID;
    const messages = [...this.#snapshot.chat.messages];
    const index = messageID ? messages.findIndex((m) => m.id === messageID) : -1;
    if (index >= 0) {
      let msg = messages[index]!;
      const answered = msg.text.length > 0 || msg.images.length > 0 || msg.files.length > 0;
      if (answered) {
        if (msg.versions.length > 0) {
          const versions = [...msg.versions, asVariant(msg)];
          msg = { ...msg, versions, version: versions.length - 1 };
        }
        messages[index] = msg;
      } else if (msg.versions.length === 0) {
        messages.splice(index, 1);
      } else {
        let restored = showVariant(msg, msg.versions[msg.version]!);
        if (restored.versions.length === 1) restored = { ...restored, versions: [] };
        messages[index] = restored;
      }
    }

    const updatedChat: Chat = {
      ...this.#snapshot.chat,
      messages,
      updated: Date.now() / 1000,
    };
    this.#store.put(updatedChat, this.#store.entries[updatedChat.id]?.base ?? null, true);
    this.#emit({
      chat: updatedChat,
      replyID: null,
      action: "",
      replying: false,
      summaries: this.#store.summaries,
      archived: this.#store.archived,
    });
    this.#abortController = null;

    if (messageID) {
      await this.#resolvePreviews(chatID, messageID);
    }

    if (this.#fresh) {
      this.#fresh = false;
      this.#queued = false;
      const finished = this.#snapshot.chat;
      this.#emit({ chat: createEmptyChat() });
      await this.#push(finished);
    } else if (this.#queued) {
      this.#queued = false;
      this.#answer();
    } else {
      await this.#push(this.#snapshot.chat);
    }
  }

  async #resolvePreviews(chatID: string, messageID: string): Promise<void> {
    if (!this.#previews) return;
    const current =
      this.#snapshot.chat.id === chatID ? this.#snapshot.chat : this.#store.chat(chatID);
    const sources = current?.messages.find((m) => m.id === messageID)?.sources;
    if (!sources || sources.length === 0) return;

    const resolved = await this.#previews.resolve(sources);
    const latest =
      this.#snapshot.chat.id === chatID ? this.#snapshot.chat : this.#store.chat(chatID);
    if (!latest) return;
    const index = latest.messages.findIndex((m) => m.id === messageID);
    if (index < 0) return;
    const target = latest.messages[index]!;
    const targetSourcesJson = JSON.stringify(target.sources);
    if (targetSourcesJson !== JSON.stringify(sources)) return;
    const clean = deduplicatedSourcesAndCitations(resolved, target.citations);
    if (
      JSON.stringify(clean.sources) === targetSourcesJson &&
      JSON.stringify(clean.citations) === JSON.stringify(target.citations)
    ) {
      return;
    }
    const nextMessages = [...latest.messages];
    nextMessages[index] = mirrorCurrentVersion({
      ...target,
      sources: clean.sources,
      citations: clean.citations,
    });
    const updated: Chat = { ...latest, messages: nextMessages, updated: Date.now() / 1000 };
    this.#store.put(updated, this.#store.entries[chatID]?.base ?? null, true);
    if (this.#snapshot.chat.id === chatID) {
      this.#emit({ chat: updated });
    }
    this.#relist();
  }

  async #push(initialUnsent: Chat): Promise<void> {
    const context = this.#remote();
    if (!context) return;
    let unsent = initialUnsent;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await context.save(unsent, this.#store.entries[unsent.id]?.base ?? null);
        const latestLocal = this.#store.chat(unsent.id);
        if (latestLocal && JSON.stringify(latestLocal) === JSON.stringify(unsent)) {
          this.#store.put(unsent, unsent.updated, false);
        }
        break;
      } catch (error) {
        if (isChatConflictError(error)) {
          unsent = {
            ...mergeChats(unsent, error.stored),
            updated: Date.now() / 1000,
          };
          this.#store.put(unsent, error.stored.updated, true);
          if (this.#snapshot.chat.id === unsent.id && !this.#snapshot.replying) {
            this.#emit({ chat: unsent });
          }
          continue;
        }
        break;
      }
    }
    this.#relist();
  }
}
