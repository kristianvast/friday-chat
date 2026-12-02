import { z } from "zod";
import { fetch } from "undici";
import { FridayError, object } from "./fridayFiles.ts";

export const customApi = z.enum(["openai-compatible", "anthropic-compatible", "ollama"]);
export type CustomApi = z.infer<typeof customApi>;
export const providerId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
export const baseUrl = z.string().trim().min(1).max(2048);
export const apiKey = z
  .string()
  .trim()
  .min(1)
  .max(8192)
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value));

export function endpoint(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new FridayError({
      status: 400,
      detail: "Expected an HTTP(S) base URL without credentials, query, or fragment.",
    });
  }
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new FridayError({ status: 400, detail: "Use HTTPS for non-loopback provider URLs." });
  }
  return url;
}

export const knownProviders = {
  "anthropic-subscription": { label: "Claude Subscription", type: "oauth" },
  "chatgpt-subscription": { label: "ChatGPT / Codex Subscription", type: "oauth" },
  anthropic: { label: "Anthropic", type: "api_key" },
  openai: { label: "OpenAI", type: "api_key" },
  google: { label: "Google Gemini", type: "api_key" },
  "github-copilot": { label: "GitHub Copilot", type: "oauth" },
  openrouter: { label: "OpenRouter", type: "api_key" },
  xai: { label: "xAI", type: "api_key" },
  ollama: { label: "Ollama", type: "custom" },
} as const;

const probeUrls: Readonly<Record<string, string>> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
  openrouter: "https://openrouter.ai/api/v1",
  xai: "https://api.x.ai/v1",
  ollama: "http://127.0.0.1:11434",
};

export async function verifyCredential(input: {
  readonly providerId: string;
  readonly apiKey?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly api?: CustomApi;
}) {
  const base =
    input.baseUrl ??
    (Object.hasOwn(probeUrls, input.providerId) ? probeUrls[input.providerId] : undefined);
  if (!base)
    throw new FridayError({
      status: 400,
      detail: "This provider requires a supported custom base URL.",
    });
  const url = endpoint(base);
  const anthropic = input.api === "anthropic-compatible" || input.providerId === "anthropic";
  const ollama = input.api === "ollama" || input.providerId === "ollama";
  const google = input.providerId === "google";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${ollama ? "/api/tags" : "/models"}`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (anthropic) headers["anthropic-version"] = "2023-06-01";
  if (input.apiKey) {
    if (anthropic) headers["x-api-key"] = input.apiKey;
    else if (google) headers["x-goog-api-key"] = input.apiKey;
    else headers["authorization"] = `Bearer ${input.apiKey}`;
  }
  const signal = AbortSignal.timeout(8000);
  try {
    const response = await fetch(url, { signal, redirect: "error", headers });
    if (!response.ok) {
      await response.body?.cancel();
      return {
        ok: false,
        status: response.status,
        detail: "Provider rejected the model-list request.",
      };
    }
    if (!response.body)
      return { ok: false, status: response.status, detail: "Provider returned no model catalog." };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let data = "";
    let bytes = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.length;
        if (bytes > 4 * 1024 * 1024)
          return { ok: false, status: response.status, detail: "Provider catalog is too large." };
        data += decoder.decode(chunk.value, { stream: true });
      }
      const payload: unknown = JSON.parse(data + decoder.decode());
      const models = object(payload)[google || ollama ? "models" : "data"];
      return Array.isArray(models)
        ? {
            ok: true,
            status: response.status,
            detail: "Provider model list is reachable.",
            modelsCount: models.length,
          }
        : { ok: false, status: response.status, detail: "Unexpected provider model-list format." };
    } finally {
      await reader.cancel();
    }
  } catch (error) {
    if (error instanceof Error)
      return {
        ok: false,
        status: null,
        detail: signal.aborted ? "Probe timed out." : "Probe failed.",
      };
    throw error;
  }
}
