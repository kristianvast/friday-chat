import { z } from "zod";

import {
  apiKey,
  baseUrl,
  customApi,
  endpoint,
  knownProviders,
  providerId,
  verifyCredential,
  type CustomApi,
} from "./fridayAuthProbe.ts";
import { FridayError, isObject, object, readJson, updateJson } from "./fridayFiles.ts";
import { createOAuthSessions } from "./fridayOAuth.ts";
import type { FridayPaths } from "./fridayPaths.ts";

export const apiKeyInput = z.strictObject({ providerId, apiKey, baseUrl: baseUrl.optional() });
export const verifyKeyInput = apiKeyInput.extend({ apiKey: apiKey.optional() });
const engineApi = {
  "openai-compatible": "openai-completions",
  "anthropic-compatible": "anthropic-messages",
  ollama: "openai-completions",
};
const customModel = z.strictObject({
  id: z.string().trim().min(1).max(512),
  name: z.string().trim().min(1).max(512).optional(),
  reasoning: z.boolean().optional(),
  contextWindow: z.number().int().positive().optional(),
  maxTokens: z.number().int().positive().optional(),
});
export const customServerInput = z.strictObject({
  id: providerId,
  name: z.string().trim().min(1).max(512).optional(),
  baseUrl,
  api: customApi,
  apiKey: apiKey.optional(),
  models: z.array(customModel).max(1000).optional(),
});

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);
const mask = (key: string) => (key.length > 8 ? `${key.slice(0, 4)}...${key.slice(-4)}` : "••••");
const storedKey = (key: string) => key.replace(/[$!]/g, "$$$&");
function typeOf(entry: Record<string, unknown>) {
  if (entry["type"] === "oauth") return "oauth";
  if (entry["type"] === "api_key" || entry["type"] === "api") return "api_key";
  return "none";
}
const isBuiltin = (id: string): id is keyof typeof knownProviders =>
  Object.hasOwn(knownProviders, id);

function literalKey(entry: unknown) {
  const record = object(entry);
  const configured = typeOf(record) === "api_key" ? text(record["key"]) : undefined;
  return configured && !/^(?:!|\$(?![$!]))/.test(configured)
    ? configured.replace(/\$([$!])/g, "$1")
    : undefined;
}

function providerEntries(config: Record<string, unknown>) {
  if (config["providers"] === undefined) return {};
  if (!isObject(config["providers"]))
    throw new FridayError({ status: 500, detail: "Invalid OmO provider configuration." });
  return config["providers"];
}

function customApiOf(config: Record<string, unknown>): CustomApi {
  if (config["fridayApi"] === "ollama") return "ollama";
  return config["api"] === "anthropic-messages" ? "anthropic-compatible" : "openai-compatible";
}

function customView(id: string, value: unknown) {
  const record = object(value);
  const rawUrl = text(record["baseUrl"]);
  const parsed = rawUrl ? URL.parse(rawUrl) : null;
  const baseUrl =
    parsed &&
    !parsed.username &&
    !parsed.password &&
    !parsed.search &&
    !parsed.hash &&
    ["http:", "https:"].includes(parsed.protocol)
      ? parsed.toString()
      : null;
  const models = Array.isArray(record["models"])
    ? record["models"].flatMap((value: unknown) => {
        const result = customModel.strip().safeParse(value);
        return result.success ? [result.data] : [];
      })
    : [];
  return { id, name: text(record["name"]) ?? id, baseUrl, api: customApiOf(record), models };
}

export function createFridayAuthService(paths: FridayPaths) {
  async function writeKey(id: string, key: string) {
    await updateJson(paths.authJsonPath, (current) => ({
      ...current,
      [id]: { type: "api_key", key: storedKey(key) },
    }));
  }
  async function listModelsJsonProviders() {
    const entries = Object.entries(providerEntries(await readJson(paths.modelsJsonPath))).map(
      ([id, entry]) => ({
        ...customView(id, entry),
        builtin: isBuiltin(id),
      }),
    );
    return { path: paths.modelsJsonPath, providers: entries };
  }
  async function listCustomServers() {
    return Object.entries(providerEntries(await readJson(paths.modelsJsonPath)))
      .filter(([id]) => !isBuiltin(id))
      .map(([id, entry]) => customView(id, entry));
  }
  async function testCustomServer(id: string) {
    const entry = (await listCustomServers()).find((server) => server.id === id);
    if (!entry?.baseUrl) throw new FridayError({ status: 404, detail: "Custom server not found." });
    const auth = await readJson(paths.authJsonPath);
    const key = Object.hasOwn(auth, id) ? literalKey(auth[id]) : undefined;
    const url = endpoint(entry.baseUrl);
    if (entry.api === "ollama") url.pathname = url.pathname.replace(/\/v1\/?$/, "");
    return verifyCredential({
      providerId: id,
      baseUrl: url.toString(),
      api: entry.api,
      apiKey: key,
    });
  }
  return {
    ...createOAuthSessions(paths),
    listCustomServers,
    listModelsJsonProviders,
    async listAuthProviders() {
      const [auth, custom] = await Promise.all([readJson(paths.authJsonPath), listCustomServers()]);
      const customById = new Map(custom.map((entry) => [entry.id, entry]));
      const ids = [...Object.keys(knownProviders), ...custom.map(({ id }) => id)];
      return ids.map((id) => {
        const config = customById.get(id);
        const known = isBuiltin(id) ? knownProviders[id] : undefined;
        const credential = Object.hasOwn(auth, id) ? auth[id] : undefined;
        const accounts = (Array.isArray(credential) ? credential : [credential]).map(object);
        const entry = accounts.find((item) => typeOf(item) !== "none") ?? {};
        const directKey = typeof credential === "string" ? credential : undefined;
        const key = directKey ?? (typeOf(entry) === "api_key" ? text(entry["key"]) : undefined);
        const oauth = typeOf(entry) === "oauth";
        const connected =
          (oauth &&
            Boolean(
              text(entry["access"]) ??
              text(entry["refresh"]) ??
              text(entry["accessToken"]) ??
              text(entry["refreshToken"]),
            )) ||
          Boolean(key) ||
          id === "ollama" ||
          Boolean(config?.baseUrl);
        let authType: "oauth" | "api_key" | "custom" | "none";
        if (oauth) authType = "oauth";
        else if (key) authType = "api_key";
        else if (config) authType = "custom";
        else authType = known?.type ?? "none";
        return {
          id,
          label: known?.label ?? config?.name ?? id,
          connected,
          authType,
          accountLabel: oauth
            ? (text(entry["accountLabel"]) ?? text(entry["email"]) ?? "Signed-in account")
            : null,
          maskedKey: key ? mask(key.replace(/\$([$!])/g, "$1")) : null,
        };
      });
    },
    async saveApiKey(id: string, key: string, url?: string) {
      const parsed = apiKeyInput.safeParse({ providerId: id, apiKey: key, baseUrl: url });
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid provider ID or API key." });
      if (isBuiltin(id) && knownProviders[id].type === "oauth")
        throw new FridayError({ status: 400, detail: "This provider requires OAuth." });
      if (url !== undefined) {
        const baseUrl = endpoint(url).toString();
        await updateJson(paths.modelsJsonPath, (current) => {
          const providers = providerEntries(current);
          return {
            ...current,
            providers: { ...providers, [id]: { ...object(providers[id]), baseUrl } },
          };
        });
      }
      await writeKey(id, parsed.data.apiKey);
      return { ok: true, providerId: id, maskedKey: mask(parsed.data.apiKey) };
    },
    async verifyApiKey(id: string, key?: string, url?: string) {
      const parsed = verifyKeyInput.safeParse({ providerId: id, apiKey: key, baseUrl: url });
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid provider probe parameters." });
      if (isBuiltin(id) && knownProviders[id].type === "oauth")
        throw new FridayError({ status: 400, detail: "This provider requires OAuth." });
      const custom = (await listCustomServers()).find((entry) => entry.id === id);
      if (!isBuiltin(id) && !custom && !url)
        throw new FridayError({ status: 404, detail: "Provider not found." });
      if (key === undefined && url === undefined && custom) return testCustomServer(id);
      const savedKey =
        key === undefined && url === undefined
          ? literalKey((await readJson(paths.authJsonPath))[id])
          : undefined;
      return verifyCredential({
        ...parsed.data,
        ...(savedKey ? { apiKey: savedKey } : {}),
        ...(custom ? { api: custom.api, baseUrl: url ?? custom.baseUrl ?? undefined } : {}),
      });
    },
    async removeProviderAuth(id: string) {
      if (!providerId.safeParse(id).success)
        throw new FridayError({ status: 400, detail: "Invalid provider ID." });
      await updateJson(paths.authJsonPath, (current) => {
        if (!Object.hasOwn(current, id))
          throw new FridayError({ status: 404, detail: "Provider credential not found." });
        const next = { ...current };
        delete next[id];
        return next;
      });
      return { ok: true };
    },
    async upsertCustomServer(input: z.infer<typeof customServerInput>) {
      const parsed = customServerInput.safeParse(input);
      if (!parsed.success || isBuiltin(parsed.data.id))
        throw new FridayError({ status: 400, detail: "Invalid custom server configuration." });
      const { id, name, api, apiKey, models } = parsed.data;
      const url = endpoint(parsed.data.baseUrl);
      if (api === "ollama" && !url.pathname.endsWith("/v1"))
        url.pathname = `${url.pathname.replace(/\/+$/, "")}/v1`;
      const next = await updateJson(paths.modelsJsonPath, (current) => {
        const providers = providerEntries(current);
        return {
          ...current,
          providers: {
            ...providers,
            [id]: {
              ...object(providers[id]),
              ...(name ? { name } : {}),
              baseUrl: url.toString(),
              api: engineApi[api],
              fridayApi: api,
              ...(models ? { models } : {}),
            },
          },
        };
      });
      if (apiKey) await writeKey(id, apiKey);
      return customView(id, providerEntries(next)[id]);
    },
    async removeCustomServer(id: string) {
      if (!providerId.safeParse(id).success || isBuiltin(id))
        throw new FridayError({ status: 400, detail: "Invalid custom server ID." });
      await updateJson(paths.modelsJsonPath, (current) => {
        const providers = { ...providerEntries(current) };
        if (!Object.hasOwn(providers, id))
          throw new FridayError({ status: 404, detail: "Custom server not found." });
        delete providers[id];
        return { ...current, providers };
      });
      return { ok: true };
    },
    testCustomServer,
  };
}
