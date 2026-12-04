import {
  createChatError,
  extractHttpError,
  type ChatAccount,
  type TurnTransport,
} from "./chatTypes";

export interface TurnStreamOptions {
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly retryDelayMs?: (attempt: number) => number;
  readonly maxRetries?: number;
}

function isAbortError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return true;
  if (typeof error === "object" && error !== null && "code" in error) {
    return (error as { code?: unknown }).code === "ABORT_ERR";
  }
  return false;
}

function isRetryableStreamError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  if (
    error instanceof Error &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number"
  ) {
    return false;
  }
  return true;
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw createAbortError();
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function createAbortError(): Error {
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

async function* readLinesFromFetch(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    const full = await response.text();
    for (const line of full.split(/\r?\n/)) {
      if (signal?.aborted) throw createAbortError();
      yield line;
    }
    return;
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal?.aborted) throw createAbortError();
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx = buffer.indexOf("\n");
      while (idx >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        yield line;
        idx = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) {
      yield buffer.replace(/\r$/, "");
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
}

async function* streamLinesWithXHR(
  url: string,
  method: "GET" | "POST",
  headers: Record<string, string>,
  body: string | null,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const queue: string[] = [];
  let done = false;
  let failure: Error | null = null;
  let notify: (() => void) | null = null;
  const wake = () => {
    const fn = notify;
    notify = null;
    fn?.();
  };

  const xhr = new XMLHttpRequest();
  let processed = 0;
  let lineBuffer = "";
  let statusChecked = false;

  const pushChunk = (final: boolean) => {
    const text = xhr.responseText ?? "";
    if (!statusChecked && xhr.readyState >= 2) {
      statusChecked = true;
      if (xhr.status !== 200 && xhr.status !== 0) {
        if (!final) return;
      }
    }
    if (xhr.status !== 200 && xhr.status !== 0) return;
    if (text.length > processed) {
      lineBuffer += text.slice(processed);
      processed = text.length;
      let idx = lineBuffer.indexOf("\n");
      while (idx >= 0) {
        queue.push(lineBuffer.slice(0, idx).replace(/\r$/, ""));
        lineBuffer = lineBuffer.slice(idx + 1);
        idx = lineBuffer.indexOf("\n");
      }
      wake();
    }
    if (final && lineBuffer.length > 0) {
      queue.push(lineBuffer.replace(/\r$/, ""));
      lineBuffer = "";
      wake();
    }
  };

  const onAbort = () => {
    xhr.abort();
    failure = createAbortError();
    done = true;
    wake();
  };
  if (signal?.aborted) throw createAbortError();
  signal?.addEventListener("abort", onAbort, { once: true });

  xhr.open(method, url, true);
  for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
  xhr.onprogress = () => pushChunk(false);
  xhr.onload = () => {
    if (xhr.status !== 200) {
      failure =
        extractHttpError(xhr.status, xhr.responseText ?? "", "Friday") ??
        createChatError("Friday did not answer", xhr.status);
    } else {
      pushChunk(true);
    }
    done = true;
    wake();
  };
  xhr.onerror = () => {
    failure = createChatError("Network error while streaming from Friday");
    done = true;
    wake();
  };
  xhr.onabort = () => {
    if (!failure) failure = createAbortError();
    done = true;
    wake();
  };
  xhr.send(body);

  try {
    while (true) {
      while (queue.length > 0) {
        yield queue.shift()!;
      }
      if (failure) throw failure;
      if (done) return;
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!done) xhr.abort();
  }
}

export class TurnStream implements TurnTransport {
  readonly #account: ChatAccount;
  readonly #fetchImpl?: typeof globalThis.fetch;
  readonly #retryDelayMs: (attempt: number) => number;
  readonly #maxRetries: number;

  constructor(account: ChatAccount, options?: TurnStreamOptions) {
    this.#account = account;
    this.#fetchImpl = options?.fetchImpl;
    this.#retryDelayMs = options?.retryDelayMs ?? ((attempt) => attempt * 400);
    this.#maxRetries = options?.maxRetries ?? 5;
  }

  async *events(
    model: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): AsyncGenerator<Record<string, unknown>> {
    let turnId: string | null = null;
    let lastEventId = 0;
    let attempts = 0;

    while (true) {
      if (signal?.aborted) throw createAbortError();
      try {
        const token = await this.#account.getIdToken();
        const base = this.#account.gatewayURL.replace(/\/+$/, "");
        const url =
          turnId !== null
            ? `${base}/v1/turns/${encodeURIComponent(turnId)}?after=${lastEventId}`
            : `${base}/v1/turns`;
        const method: "GET" | "POST" = turnId !== null ? "GET" : "POST";
        const headers: Record<string, string> = {
          Authorization: `Bearer ${token}`,
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        };
        const payload = method === "POST" ? JSON.stringify({ model, body }) : null;

        const useXhr =
          this.#fetchImpl === undefined &&
          typeof XMLHttpRequest !== "undefined" &&
          typeof navigator !== "undefined" &&
          navigator.product === "ReactNative";

        let lines: AsyncIterable<string>;
        if (useXhr) {
          lines = streamLinesWithXHR(url, method, headers, payload, signal);
        } else {
          const fetchFn = this.#fetchImpl ?? globalThis.fetch;
          const response = await fetchFn(url, {
            method,
            headers,
            ...(payload !== null ? { body: payload } : {}),
            signal,
          });
          if (response.status !== 200) {
            const text = await response.text();
            throw (
              extractHttpError(response.status, text, "Friday") ??
              createChatError("Friday did not answer", response.status)
            );
          }
          lines = readLinesFromFetch(response, signal);
        }

        let naming = false;
        for await (const line of lines) {
          if (signal?.aborted) throw createAbortError();
          if (line === "event: turn") {
            naming = true;
          } else if (line.startsWith("id: ")) {
            const parsedId = Number.parseInt(line.slice(4).trim(), 10);
            if (!Number.isNaN(parsedId)) lastEventId = parsedId;
          } else if (line.startsWith("data: ")) {
            const raw = line.slice(6);
            if (naming) {
              naming = false;
              try {
                const parsed = JSON.parse(raw) as { readonly id?: unknown };
                if (typeof parsed.id === "string" && parsed.id.length > 0) {
                  turnId = parsed.id;
                }
              } catch {}
            } else {
              attempts = 0;
              try {
                const parsed = JSON.parse(raw) as Record<string, unknown>;
                yield parsed;
              } catch {}
            }
          }
        }
        return;
      } catch (error) {
        if (turnId !== null && attempts < this.#maxRetries && isRetryableStreamError(error)) {
          attempts += 1;
          await sleep(this.#retryDelayMs(attempts), signal);
          continue;
        }
        throw error;
      }
    }
  }
}
