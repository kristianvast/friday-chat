import {
  FRIDAY_AGENT_REPLY_DECLARATION,
  FRIDAY_MAC_TASK_DECLARATION,
  FRIDAY_TOOL_REPLIES,
} from "@t3tools/shared/fridayChatTools";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  createChatConflictError,
  extractHttpError,
  normalizeChat,
  type Chat,
  type ChatAccount,
  type ChatSource,
  type ChatSummary,
  type ChatTools,
} from "./chatTypes";

export class ContextClient {
  readonly #account: ChatAccount;
  readonly #fetchImpl: typeof globalThis.fetch;

  constructor(account: ChatAccount, fetchImpl?: typeof globalThis.fetch) {
    this.#account = account;
    this.#fetchImpl = fetchImpl ?? globalThis.fetch;
  }

  async #send(
    base: string,
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
    body?: unknown,
  ): Promise<Response> {
    const token = await this.#account.getIdToken();
    const url = `${base.replace(/\/+$/, "")}/v1/${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    };
    return this.#fetchImpl(url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  async #checked(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
    body?: unknown,
  ): Promise<string> {
    const response = await this.#send(this.#account.contextURL, `context/${path}`, method, body);
    const text = await response.text();
    const err = extractHttpError(response.status, text, "Friday's context");
    if (err) throw err;
    return text;
  }

  async chats(): Promise<ReadonlyArray<ChatSummary>> {
    const text = await this.#checked("chats");
    const reply = JSON.parse(text) as { readonly chats?: ReadonlyArray<Record<string, unknown>> };
    return (reply.chats ?? []).map((item) => ({
      id: String(item.id ?? ""),
      title: typeof item.title === "string" ? item.title : "",
      updated: typeof item.updated === "number" ? item.updated : 0,
      pinned: item.pinned === true,
      archived: item.archived === true,
    }));
  }

  async chat(id: string): Promise<Chat> {
    const text = await this.#checked(`chats/${encodeURIComponent(id)}`);
    const raw = JSON.parse(text) as Record<string, unknown>;
    return normalizeChat(raw, id);
  }

  async save(chat: Chat, base: number | null): Promise<void> {
    const strippedMessages = chat.messages.map((msg) => ({
      ...msg,
      images: [],
      files: msg.files.map((f) => ({ ...f, data: "" })),
      versions: msg.versions.map((v) => ({ ...v, images: [] })),
    }));
    const payload: Record<string, unknown> = {
      title: chat.title,
      updated: chat.updated,
      pinned: chat.pinned,
      archived: chat.archived,
      messages: strippedMessages,
    };
    if (base !== null) payload.base = base;

    const response = await this.#send(
      this.#account.contextURL,
      `context/chats/${encodeURIComponent(chat.id)}`,
      "PUT",
      payload,
    );
    const text = await response.text();
    if (response.status === 409) {
      try {
        const reply = JSON.parse(text) as { readonly chat?: Record<string, unknown> };
        if (reply.chat && typeof reply.chat === "object") {
          throw createChatConflictError(normalizeChat(reply.chat, chat.id));
        }
      } catch (err) {
        if (err instanceof Error && "isChatConflict" in err) throw err;
      }
    }
    const err = extractHttpError(response.status, text, "Friday's context");
    if (err) throw err;
  }

  async delete(id: string): Promise<void> {
    await this.#checked(`chats/${encodeURIComponent(id)}`, "DELETE");
  }

  async task(text: string): Promise<void> {
    await this.#checked("task", "POST", { text });
  }

  async tools(): Promise<ReadonlyArray<Record<string, unknown>>> {
    const text = await this.#checked("tool");
    const reply = JSON.parse(text) as { readonly tools?: ReadonlyArray<Record<string, unknown>> };
    return reply.tools ?? [];
  }

  async tool(name: string, args: Record<string, string> = {}): Promise<Record<string, unknown>> {
    const text = await this.#checked("tool", "POST", { name, arguments: args });
    const parsed = JSON.parse(text) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  }

  async replyToEvent(
    id: string,
    mode: string,
    answers: Record<string, unknown>,
    text: string,
  ): Promise<void> {
    await this.#checked(`events/${encodeURIComponent(id)}/reply`, "POST", {
      mode,
      answers,
      text,
    });
  }
}

export class PreviewClient {
  readonly #account: ChatAccount;
  readonly #fetchImpl: typeof globalThis.fetch;

  constructor(account: ChatAccount, fetchImpl?: typeof globalThis.fetch) {
    this.#account = account;
    this.#fetchImpl = fetchImpl ?? globalThis.fetch;
  }

  async resolve(sources: ReadonlyArray<ChatSource>): Promise<ReadonlyArray<ChatSource>> {
    const result = [...sources];
    const concurrency = 8;
    let cursor = 0;

    const worker = async () => {
      while (cursor < sources.length) {
        const idx = cursor;
        cursor += 1;
        try {
          result[idx] = await this.preview(sources[idx]!);
        } catch {}
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, sources.length) }, () => worker());
    await Promise.all(workers);
    return result;
  }

  async preview(source: ChatSource): Promise<ChatSource> {
    const token = await this.#account.getIdToken();
    const url = `${this.#account.gatewayURL.replace(/\/+$/, "")}/v1/preview?url=${encodeURIComponent(source.url)}`;
    const response = await this.#fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const text = await response.text();
    const err = extractHttpError(response.status, text, "Friday");
    if (err) throw err;
    const page = JSON.parse(text) as {
      readonly url?: string;
      readonly title?: string;
      readonly site?: string;
      readonly description?: string;
      readonly image?: string;
    };
    const filled = (value?: string) => (value && value.length > 0 ? value : undefined);
    return {
      url: filled(page.url) ?? source.url,
      title: filled(page.title) ?? source.title,
      site: filled(page.site) ?? source.site,
      image: filled(page.image) ?? source.image,
      snippet: filled(page.description) ?? source.snippet,
    };
  }
}

export class ContextTools implements ChatTools {
  readonly #context: ContextClient;
  #cached: Array<Record<string, unknown>> = [];

  constructor(context: ContextClient) {
    this.#context = context;
  }

  async declarations(): Promise<ReadonlyArray<Record<string, unknown>>> {
    if (this.#cached.length > 0) return this.#cached;
    let remoteTools: ReadonlyArray<Record<string, unknown>> = [];
    try {
      remoteTools = await this.#context.tools();
    } catch {
      return [];
    }
    const mapped: Array<Record<string, unknown>> = remoteTools.map((tool) => {
      const result: Record<string, unknown> = {
        name: typeof tool.name === "string" ? tool.name : "",
        description: typeof tool.description === "string" ? tool.description : "",
      };
      const schema =
        typeof tool.inputSchema === "object" && tool.inputSchema !== null
          ? (tool.inputSchema as Record<string, unknown>)
          : undefined;
      const fields =
        typeof schema?.properties === "object" && schema.properties !== null
          ? (schema.properties as Record<string, Record<string, unknown>>)
          : undefined;
      if (fields && Object.keys(fields).length > 0) {
        const properties: Record<string, { type: string; description: string }> = {};
        for (const [k, v] of Object.entries(fields)) {
          properties[k] = {
            type: "STRING",
            description: typeof v?.description === "string" ? v.description : "",
          };
        }
        result.parameters = {
          type: "OBJECT",
          properties,
          required: Array.isArray(schema?.required) ? schema.required : [],
        };
      }
      return result;
    });

    if (mapped.length > 0) {
      mapped.push(FRIDAY_MAC_TASK_DECLARATION, FRIDAY_AGENT_REPLY_DECLARATION);
    }

    this.#cached = mapped;
    return this.#cached;
  }

  label(name: string, args: Record<string, unknown>): string {
    switch (name) {
      case "friday_core_memory":
        return m(msg("Checking memory"));
      case "friday_recall":
        return args.scope === "activity"
          ? m(msg("Looking at what you did on the Mac"))
          : m(msg("Searching memory"));
      case "friday_remember":
        return m(msg("Saving to memory"));
      case "friday_today":
        return m(msg("Reading Today"));
      case "friday_snapshots":
        return m(msg("Looking at what you did on the Mac"));
      case "friday_chronicle":
        return m(msg("Reading your days"));
      case "friday_mac_task":
        return m(msg("Sending to your Mac"));
      case "friday_agent_reply":
        return m(msg("Replying to agent on your Mac"));
      default:
        return m(msg("Working"));
    }
  }

  async run(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    try {
      if (name === "friday_mac_task") {
        await this.#context.task(typeof args.text === "string" ? args.text : "");
        return { status: "ok", message: FRIDAY_TOOL_REPLIES.macTaskSent };
      }
      if (name === "friday_agent_reply") {
        const eventId = typeof args.event_id === "string" ? args.event_id.trim() : "";
        if (!eventId) return { status: "error", message: FRIDAY_TOOL_REPLIES.missingEventId };
        const text = typeof args.text === "string" ? args.text : "";
        let answers: Record<string, unknown> = {};
        if (typeof args.answers_json === "string" && args.answers_json.length > 0) {
          try {
            answers = JSON.parse(args.answers_json) as Record<string, unknown>;
          } catch {}
        }
        await this.#context.replyToEvent(eventId, "ask_friday", answers, text);
        return { status: "ok", message: FRIDAY_TOOL_REPLIES.agentReplySent };
      }
      const stringArgs: Record<string, string> = {};
      for (const [k, v] of Object.entries(args)) {
        stringArgs[k] = String(v ?? "");
      }
      return await this.#context.tool(name, stringArgs);
    } catch (error) {
      return {
        status: "error",
        message: error instanceof Error ? error.message : FRIDAY_TOOL_REPLIES.toolFailed,
      };
    }
  }
}
