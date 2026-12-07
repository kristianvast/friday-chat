import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import { ChatEngine } from "./chatEngine";
import { createMemoryChatStorage } from "./chatStore";
import {
  createMessage,
  deduplicatedSourcesAndCitations,
  type Chat,
  type ChatAccount,
  type ChatTools,
  type TurnTransport,
} from "./chatTypes";
import { ContextClient, ContextTools } from "./contextClient";
import { TurnStream } from "./turnStream";

class ScriptedTurns implements TurnTransport {
  readonly calls: Array<{ readonly model: string; readonly body: Record<string, unknown> }> = [];
  readonly #streams: Array<ReadonlyArray<Record<string, unknown>>>;

  constructor(streams: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>) {
    this.#streams = [...streams];
  }

  async *events(
    model: string,
    body: Record<string, unknown>,
  ): AsyncGenerator<Record<string, unknown>> {
    this.calls.push({ model, body });
    const chunks = this.#streams.shift() ?? [];
    for (const chunk of chunks) {
      yield chunk;
    }
  }
}

const noTools: ChatTools = {
  declarations: async () => [],
  label: () => "Working",
  run: async () => ({}),
};

function chunk(
  parts: ReadonlyArray<Record<string, unknown>>,
  grounding?: Record<string, unknown>,
): Record<string, unknown> {
  const candidate: Record<string, unknown> = { content: { role: "model", parts } };
  if (grounding) candidate.groundingMetadata = grounding;
  return { candidates: [candidate] };
}

const testAccount: ChatAccount = {
  gatewayURL: "http://127.0.0.1:8801",
  contextURL: "http://127.0.0.1:8802",
  getIdToken: async () => "test-jwt",
};

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

function makeEngine(
  turns: TurnTransport,
  options?: {
    readonly tools?: ChatTools;
    readonly context?: () => ContextClient | null;
    readonly initialMode?: "fast" | "thinking";
    readonly flushIntervalMs?: number;
  },
) {
  return new ChatEngine({
    storage: createMemoryChatStorage(),
    turns,
    tools: options?.tools ?? noTools,
    context: options?.context ?? (() => null),
    persona: () => "You are Friday.",
    initialMode: options?.initialMode ?? "thinking",
    flushIntervalMs: options?.flushIntervalMs ?? 0,
  });
}

function sseResponse(lines: ReadonlyArray<string>, failAfterIndex?: number): Response {
  const encoder = new TextEncoder();
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (failAfterIndex !== undefined && index === failAfterIndex) {
        controller.error(new TypeError("network connection lost"));
        return;
      }
      if (index >= lines.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(`${lines[index]}\n`));
      index += 1;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

describe("Friday ChatEngine & TurnStream", () => {
  it("streams chunks with coalescing, thought, grounding, and deduplicated sources", async () => {
    const turns = new ScriptedTurns([
      [
        chunk([{ text: "**Looking it up**\nChecking capital.", thought: true }]),
        chunk([{ toolCall: { toolType: "GOOGLE_SEARCH_WEB" } }]),
        chunk([{ text: "Oslo is the capital." }]),
        chunk([{ text: " About 700k people live there." }], {
          webSearchQueries: ["capital of norway"],
          groundingChunks: [
            { web: { uri: "https://www.snl.no/Oslo/?utm_source=test", title: "snl.no" } },
            { web: { uri: "https://snl.no/Oslo#top", title: "SNL Oslo" } },
            { web: { uri: "https://wikipedia.org/wiki/Oslo", title: "wikipedia.org" } },
          ],
          groundingSupports: [
            { segment: { text: "Oslo is the capital." }, groundingChunkIndices: [0, 1, 2] },
          ],
        }),
      ],
    ]);

    const engine = makeEngine(turns, { flushIntervalMs: 10 });
    engine.send("What is the capital of Norway?");
    await engine.currentWork;

    const reply = engine.getSnapshot().chat.messages.at(-1)!;
    expect(reply.text).toBe("Oslo is the capital. About 700k people live there.");
    expect(reply.thought).toContain("**Looking it up**");
    expect(reply.thoughtSeconds).toBeTypeOf("number");
    expect(reply.queries).toEqual(["capital of norway"]);
    expect(reply.sources.map((s) => s.site)).toEqual(["snl.no", "wikipedia.org"]);
    expect(reply.citations).toEqual([{ text: "Oslo is the capital.", sources: [0, 1] }]);
    expect(reply.actions).toEqual(["Searching the web"]);
    expect(turns.calls[0]!.model).toBe("gemini-4-hydrogen");
  });

  it("reattaches TurnStream with ?after=<last id> after a mid-stream drop", async () => {
    const requests: Array<{ readonly url: string; readonly method: string }> = [];

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      requests.push({ url, method });

      if (requests.length === 1) {
        return sseResponse(
          [
            "event: turn",
            'data: {"id":"turn-42"}',
            "id: 1",
            'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Hello "}]}}]}',
            "id: 2",
          ],
          4,
        );
      }
      return sseResponse([
        "id: 2",
        'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"world!"}]}}]}',
      ]);
    }) as typeof globalThis.fetch;

    const stream = new TurnStream(testAccount, {
      fetchImpl,
      retryDelayMs: () => 1,
    });

    const received: string[] = [];
    for await (const ev of stream.events("gemini-3.8-flash", { contents: [] })) {
      const candidates = ev.candidates as Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
      const text = candidates[0]?.content?.parts?.[0]?.text;
      if (text) received.push(text);
    }

    expect(received).toEqual(["Hello ", "world!"]);
    expect(requests).toEqual([
      { url: "http://127.0.0.1:8801/v1/turns", method: "POST" },
      { url: "http://127.0.0.1:8801/v1/turns/turn-42?after=1", method: "GET" },
    ]);
  });

  it("runs the tool loop for friday_mac_task, create_image, and ask_question", async () => {
    const macTasks: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith("/v1/context/tool") && (!init?.method || init.method === "GET")) {
        return Response.json({
          tools: [{ name: "friday_today", description: "Read today" }],
        });
      }
      if (url.endsWith("/v1/context/task") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { text: string };
        macTasks.push(body.text);
        return Response.json({ ok: true });
      }
      return Response.json({ ok: true });
    }) as typeof globalThis.fetch;

    const contextClient = new ContextClient(testAccount, fetchImpl);
    const contextTools = new ContextTools(contextClient);

    const turns = new ScriptedTurns([
      [
        chunk([
          {
            functionCall: {
              id: "call-1",
              name: "friday_mac_task",
              args: { text: "Open the ferry timetable" },
            },
          },
        ]),
      ],
      [
        chunk([
          {
            functionCall: {
              name: "create_image",
              args: { prompt: "a ferry in a fjord" },
            },
          },
        ]),
      ],
      [chunk([{ inlineData: { mimeType: "image/jpeg", data: "aW1hZ2U=" } }])],
      [
        chunk([
          {
            functionCall: {
              name: "ask_question",
              args: {
                title: "Confirm",
                questions: [
                  {
                    id: "timing",
                    question: "When should we leave?",
                    options: [{ label: "Now" }, { label: "Later" }],
                  },
                ],
              },
            },
          },
        ]),
      ],
      [chunk([{ text: "Done — sent to your Mac and drew the ferry." }])],
    ]);

    const engine = makeEngine(turns, { tools: contextTools, initialMode: "fast" });
    engine.onQuestionPresented = () => {
      queueMicrotask(() => {
        engine.submitQuestionAnswer({ timing: { selected: ["Now"], text: "" } }, "go now");
      });
    };

    engine.send("Open the ferry timetable on my Mac");
    await engine.currentWork;

    expect(macTasks).toEqual(["Open the ferry timetable"]);
    const reply = engine.getSnapshot().chat.messages.at(-1)!;
    expect(reply.text).toBe("Done — sent to your Mac and drew the ferry.");
    expect(reply.images).toEqual(["aW1hZ2U="]);
    expect(reply.actions).toEqual([
      "Sending to your Mac",
      "Creating image",
      "Waiting for your answer",
    ]);
    expect(turns.calls.map((c) => c.model)).toEqual([
      "gemini-3.8-flash",
      "gemini-3.8-flash",
      "gemini-3.1-flash-image",
      "gemini-3.8-flash",
      "gemini-3.8-flash",
    ]);
  });

  it("uploads a sent photo, names it to the model, and shows a saved file with show_saved", async () => {
    const photo = Buffer.from("photo-bytes");
    const photoID = `file:${NodeCrypto.createHash("sha256").update(photo).digest("hex")}`;
    const pdf = Buffer.from("%PDF-1.7 recipe");
    const pdfID = `file:${NodeCrypto.createHash("sha256").update(pdf).digest("hex")}`;
    const uploads: Array<{
      readonly url: string;
      readonly type: string | null;
      readonly size: number;
    }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/v1/context/files/") && init?.method === "PUT") {
        const body = init.body as Uint8Array;
        uploads.push({
          url,
          type: new Headers(init.headers).get("content-type"),
          size: body.byteLength,
        });
        return Response.json({ id: url.split("/").at(-1) });
      }
      if (url.endsWith(`/v1/context/files/${pdfID}`)) {
        return new Response(pdf, { headers: { "content-type": "application/pdf" } });
      }
      return Response.json({ tools: [] });
    }) as typeof globalThis.fetch;
    const context = new ContextClient(testAccount, fetchImpl);
    const turns = new ScriptedTurns([
      [
        chunk([
          { functionCall: { name: "show_saved", args: { file: pdfID, name: "Pasta recipe" } } },
        ]),
      ],
      [chunk([{ text: "Here is the recipe you saved." }])],
    ]);
    const engine = makeEngine(turns, { context: () => context, initialMode: "fast" });

    engine.send("Keep this and show me my pasta recipe", [photo.toString("base64")]);
    await engine.currentWork;

    expect(uploads).toEqual([
      {
        url: `http://127.0.0.1:8802/v1/context/files/${photoID}`,
        type: "image/jpeg",
        size: photo.byteLength,
      },
    ]);
    const firstRequest = turns.calls[0]!.body.contents as Array<{
      parts: Array<Record<string, unknown>>;
    }>;
    expect(firstRequest[0]!.parts).toContainEqual({
      text: `[Saved attachment image/jpeg, file=${photoID}]`,
    });
    const tools = (turns.calls[0]!.body.tools as Array<Record<string, unknown>>)[1]!
      .functionDeclarations as Array<{ name: string }>;
    expect(tools.map((t) => t.name)).toContain("show_saved");
    const [user, reply] = engine.getSnapshot().chat.messages;
    expect(user!.saved).toEqual([{ id: photoID, mime: "image/jpeg" }]);
    expect(reply!.text).toBe("Here is the recipe you saved.");
    expect(reply!.files).toEqual([
      {
        id: pdfID,
        name: "Pasta recipe",
        mime: "application/pdf",
        size: pdf.byteLength,
        data: pdf.toString("base64"),
      },
    ]);
  });

  it("merges messages on 409 conflict and retries PUT with the remote base", async () => {
    const putCalls: Array<{ readonly base: number | undefined; readonly messageCount: number }> =
      [];
    const remoteMsg = createMessage("user", "From Mac earlier", { at: 100 });

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/v1/context/chats/") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as {
          readonly base?: number;
          readonly title: string;
          readonly updated: number;
          readonly messages: ReadonlyArray<unknown>;
        };
        putCalls.push({ base: body.base, messageCount: body.messages.length });
        if (putCalls.length === 1) {
          const stored: Omit<Chat, "id"> = {
            title: body.title,
            updated: 500,
            pinned: false,
            archived: false,
            messages: [remoteMsg],
          };
          return Response.json({ chat: stored }, { status: 409 });
        }
        return Response.json({ ok: true }, { status: 200 });
      }
      return Response.json({ ok: true });
    }) as typeof globalThis.fetch;

    const contextClient = new ContextClient(testAccount, fetchImpl);
    const turns = new ScriptedTurns([[chunk([{ text: "Phone reply." }])]]);
    const engine = makeEngine(turns, {
      context: () => contextClient,
      initialMode: "fast",
    });

    engine.send("From phone");
    await engine.currentWork;

    expect(putCalls).toEqual([
      { base: undefined, messageCount: 2 },
      { base: 500, messageCount: 3 },
    ]);
    const texts = engine.getSnapshot().chat.messages.map((m) => m.text);
    expect(texts).toEqual(["From Mac earlier", "From phone", "Phone reply."]);
  });

  it("supports regenerate, versions, edit, search, rename, pin, and archive", async () => {
    const turns = new ScriptedTurns([
      [chunk([{ text: "First answer about glaciers." }])],
      [chunk([{ text: "Second answer." }])],
      [chunk([{ text: "Edited answer." }])],
    ]);
    const engine = makeEngine(turns, { initialMode: "fast" });
    engine.send("Tell me about fjords");
    await engine.currentWork;

    const chatId = engine.getSnapshot().chat.id;
    const firstReply = engine.getSnapshot().chat.messages[1]!;

    engine.regenerate(firstReply.id);
    await engine.currentWork;
    expect(engine.getSnapshot().chat.messages[1]!.text).toBe("Second answer.");
    expect(engine.getSnapshot().chat.messages[1]!.versions.map((v) => v.text)).toEqual([
      "First answer about glaciers.",
      "Second answer.",
    ]);

    engine.showVersion(firstReply.id, 0);
    engine.rate(firstReply.id, 1);
    expect(engine.getSnapshot().chat.messages[1]!.text).toBe("First answer about glaciers.");
    expect(engine.getSnapshot().chat.messages[1]!.feedback).toBe(1);

    expect(engine.search("GLACIERS").map((h) => h.chat)).toEqual([chatId]);
    await engine.rename(chatId, "Norway trip");
    await engine.pin(chatId, true);
    expect(engine.getSnapshot().summaries[0]!.title).toBe("Norway trip");
    expect(engine.getSnapshot().summaries[0]!.pinned).toBe(true);

    const userMsg = engine.getSnapshot().chat.messages[0]!;
    engine.edit(userMsg.id, "And Sweden?");
    await engine.currentWork;
    expect(engine.getSnapshot().chat.messages.map((m) => m.text)).toEqual([
      "And Sweden?",
      "Edited answer.",
    ]);

    await engine.archive(chatId, true);
    expect(engine.getSnapshot().summaries).toEqual([]);
    expect(engine.getSnapshot().archived.map((s) => s.id)).toEqual([chatId]);
  });

  it("deduplicates resolved URLs and remaps citations", () => {
    const clean = deduplicatedSourcesAndCitations(
      [
        {
          url: "https://www.swift.org/blog/6.1/?utm_source=x#top",
          title: "swift.org",
          site: "swift.org",
        },
        {
          url: "https://swift.org/blog/6.1",
          title: "Swift 6.1",
          site: "swift.org",
          image: "https://swift.org/og.png",
        },
      ],
      [{ text: "Swift 6.1 shipped.", sources: [0, 1] }],
    );
    expect(clean.sources).toHaveLength(1);
    expect(clean.sources[0]!.title).toBe("Swift 6.1");
    expect(clean.sources[0]!.image).toBe("https://swift.org/og.png");
    expect(clean.citations).toEqual([{ text: "Swift 6.1 shipped.", sources: [0] }]);
  });

  it("appends Mac agent user messages without invoking Gemini turns and updates dispatch metadata", () => {
    const turns = new ScriptedTurns([]);
    const engine = new ChatEngine({
      storage: createMemoryChatStorage(),
      turns,
      tools: noTools,
      context: () => null,
      persona: () => "You are Friday.",
      flushIntervalMs: 0,
    });

    const appended = engine.appendUserMessage("Refactor the router", {
      agentDispatch: { mode: "complex", initialStatus: "queued" },
    });
    expect(appended).not.toBeNull();
    expect(turns.calls).toHaveLength(0);
    expect(engine.getSnapshot().replying).toBe(false);
    expect(engine.getSnapshot().chat.messages).toHaveLength(1);
    expect(engine.getSnapshot().chat.messages[0]!.agentDispatch).toEqual({
      mode: "complex",
      initialStatus: "queued",
    });

    engine.updateMessageAgentDispatch(appended!.id, {
      mode: "complex",
      environmentId: "env-1",
      threadId: "thread-1",
      messageId: "msg-1",
      initialStatus: "sent",
    });
    expect(engine.getSnapshot().chat.messages[0]!.agentDispatch).toEqual({
      mode: "complex",
      environmentId: "env-1",
      threadId: "thread-1",
      messageId: "msg-1",
      initialStatus: "sent",
    });
  });
});
