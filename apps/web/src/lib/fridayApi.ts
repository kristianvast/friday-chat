import * as Schema from "effect/Schema";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { isSameOriginBrowserPrimary } from "../environments/primary/httpLayer";
import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary/target";

export class FridayApiError extends Schema.TaggedError<FridayApiError>()("FridayApiError", {
  status: Schema.Number,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export interface FridayAuthProvider {
  readonly id: string;
  readonly label: string;
  readonly connected: boolean;
  readonly authType: "oauth" | "api_key" | "custom" | "none";
  readonly accountLabel: string | null;
  readonly maskedKey: string | null;
}

export interface FridayCustomModel {
  readonly id: string;
  readonly name?: string;
  readonly reasoning?: boolean;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
}

export interface FridayCustomServer {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string | null;
  readonly api: "openai-compatible" | "anthropic-compatible" | "ollama";
  readonly models: readonly FridayCustomModel[];
}

export interface FridayModelsJsonProvider extends FridayCustomServer {
  readonly builtin: boolean;
}

export interface FridayModelsJsonCatalog {
  readonly path: string;
  readonly providers: readonly FridayModelsJsonProvider[];
}

export interface FridayCodexBarConfigProvider {
  readonly id: string;
  readonly enabled: boolean;
  readonly source?: string;
  readonly accountLabels?: readonly string[];
}

export interface FridayCodexBarRateWindow {
  readonly id: string;
  readonly label: string;
  readonly usedPercent: number;
  readonly windowMinutes?: number;
  readonly resetsAt?: string;
  readonly resetDescription?: string;
  readonly paceSummary?: string;
  readonly willLastToReset?: boolean;
}

export interface FridayCodexBarProviderUsage {
  readonly provider: string;
  readonly source?: string;
  readonly account?: string;
  readonly plan?: string;
  readonly updatedAt?: string;
  readonly windows: readonly FridayCodexBarRateWindow[];
  readonly error?: string;
}

export interface FridayCodexBarOverview {
  readonly installed: boolean;
  readonly binaryPath: string | null;
  readonly configPath: string;
  readonly configExists: boolean;
  readonly providers: readonly FridayCodexBarConfigProvider[];
  readonly usage: readonly FridayCodexBarProviderUsage[];
  readonly usageError: string | null;
  readonly fetchedAt: string;
}

export interface FridayOAuthSession {
  readonly sessionId: string;
  readonly providerId: string;
  readonly status: "running" | "completed" | "failed" | "cancelled" | "expired";
  readonly url?: string | null;
  readonly userCode?: string | null;
  readonly outputTail: string;
}

export interface FridayVerifyResult {
  readonly ok: boolean;
  readonly status: number | null;
  readonly detail: string;
  readonly modelsCount?: number;
}

export interface FridayOmoModel {
  readonly id: string;
  readonly provider: string;
  readonly name?: string;
  readonly reasoning?: boolean;
  readonly contextWindow?: number;
}

export type FridayThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface FridayResolvedModelProfile {
  readonly provider: string;
  readonly model: string;
  readonly slug: string;
  readonly name: string;
  readonly variant: string;
}

export interface FridayModelRouting {
  readonly profiles?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly categories?: Readonly<Record<string, string | Readonly<Record<string, unknown>> | null>>;
  readonly agents?: Readonly<Record<string, string | Readonly<Record<string, unknown>> | null>>;
  readonly activeProfile?: string | null;
  readonly defaultModel?: string | null;
  readonly thinkingLevel?: FridayThinkingLevel | null;
  readonly resolvedProfiles?: Readonly<Record<string, FridayResolvedModelProfile>>;
  readonly models: readonly FridayOmoModel[];
  readonly modelsError?: string;
}

export interface FridayMcpServerView {
  readonly name: string;
  readonly source: string;
  readonly scope: "global" | "project";
  readonly config: Readonly<Record<string, unknown>>;
  readonly shared?: boolean;
}

export interface FridaySkillEntry {
  readonly name: string;
  readonly path: string;
  readonly source: "bundled" | "omo" | "user" | "project" | "plugin";
  readonly enabled: boolean;
  readonly toggleable: boolean;
}

export interface FridayExtensionEntry {
  readonly name: string;
  readonly path: string;
}

export interface FridayAddonEntry {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly group: "omo" | "engine";
  readonly enabled: boolean;
  readonly configKey: string;
  readonly editable: boolean;
  readonly restartRequired: boolean;
}

export interface FridayPiPackageEntry {
  readonly source: string;
  readonly kind: "npm" | "git" | "local";
  readonly name: string;
  readonly version: string | null;
  readonly description: string | null;
  readonly installedOnDisk: boolean;
  readonly resources: readonly string[];
}

export interface FridayPiPackageSearchItem {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly publisher: string | null;
  readonly date: string | null;
  readonly npmUrl: string | null;
  readonly repositoryUrl: string | null;
  readonly installed: boolean;
}

export interface FridayPiPackageSearchResult {
  readonly total: number;
  readonly packages: readonly FridayPiPackageSearchItem[];
}

export interface FridayToolsConfigState {
  readonly omoConfigPath: string;
  readonly omoConfigReadOnly: boolean;
  readonly agentSettingsPath: string;
  readonly agentSettingsReadOnly: boolean;
}

export interface FridayToolsOverview {
  readonly mcpServers: readonly FridayMcpServerView[];
  readonly skills: readonly FridaySkillEntry[];
  readonly extensions: readonly FridayExtensionEntry[];
  readonly addons: readonly FridayAddonEntry[];
  readonly piPackages: readonly FridayPiPackageEntry[];
  readonly configState: FridayToolsConfigState;
}

export interface FridayEngineStatus {
  readonly binaryPath: string;
  readonly version: string | null;
  readonly available: boolean;
  readonly syncing: boolean;
  readonly manifest: Readonly<Record<string, unknown>>;
}

export interface FridayMemoryStore {
  readonly id: string;
  readonly name: string;
  readonly kind: "omo" | "friday";
  readonly root: string;
}

export interface FridayMemoryTreeEntry {
  readonly path: string;
  readonly type: "directory" | "file";
}

export interface FridayMemorySearchHit {
  readonly path: string;
  readonly line: number;
  readonly snippet: string;
}

export interface FridayMemoryCommit {
  readonly hash: string;
  readonly date: string;
  readonly author: string;
  readonly subject: string;
}

export type FridayPermissionState =
  | "granted"
  | "not_granted"
  | "not_determined"
  | "restricted"
  | "unsupported"
  | "unknown";

export interface FridaySafetyGates {
  readonly confirm2FA: boolean;
  readonly confirmPayment: boolean;
  readonly confirmDestructive: boolean;
  readonly pauseOnSecureInput: boolean;
}

export interface FridayCloudRelayStatus {
  readonly enabled: boolean;
  readonly mac: string | null;
  readonly gateway: string;
  readonly accountSignedIn: boolean;
  readonly accountEmail: string | null;
  readonly state: "off" | "connecting" | "connected" | "error";
  readonly activeSessions: number;
  readonly error: string | null;
}

export interface FridayCloudPairingResult {
  readonly pairingUri: string;
  readonly mac: string;
  readonly code: string;
  readonly expiresAt: string;
}

export interface FridayComputerUseStatus {
  readonly permissions: {
    readonly screenRecording: FridayPermissionState;
    readonly accessibility: FridayPermissionState;
    readonly microphone: FridayPermissionState;
  };
  readonly safetyGates: FridaySafetyGates;
  readonly session: {
    readonly state: "idle" | "running" | "paused" | "waiting_approval";
    readonly goal: string | null;
    readonly pendingApproval: string | null;
  };
  readonly actionLog: readonly {
    readonly action: string;
    readonly at: string;
    readonly note?: string;
  }[];
  readonly screenshotDataUrl: string | null;
}

async function requestJson<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options?: {
    readonly query?: Record<string, string>;
    readonly body?: unknown;
  },
): Promise<T> {
  const url = resolvePrimaryEnvironmentHttpUrl(`/api/friday${path}`, options?.query);
  const bearer = await readDesktopPrimaryBearerToken();
  const headers: Record<string, string> = {};
  if (bearer) {
    headers["Authorization"] = `Bearer ${bearer}`;
  }
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(url, {
    method,
    headers,
    credentials: isSameOriginBrowserPrimary() ? "include" : "omit",
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }
  if (!response.ok) {
    const message =
      parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string"
        ? parsed.error
        : `Request failed (${response.status})`;
    throw new FridayApiError({ status: response.status, detail: message });
  }
  return parsed as T;
}

export type FridayAgent = "complex" | "casual";

export const fridayToolsApi = (agent: FridayAgent) => {
  const base = agent === "casual" ? "/casual" : "";
  return {
    getToolsOverview: (projectCwd?: string) =>
      requestJson<FridayToolsOverview>(
        "GET",
        `${base}/tools/overview`,
        projectCwd ? { query: { projectCwd } } : {},
      ),
    upsertMcpServer: (input: {
      readonly scope: "global" | "project";
      readonly projectCwd?: string;
      readonly name: string;
      readonly config: Readonly<Record<string, unknown>>;
    }) => requestJson<FridayMcpServerView>("POST", `${base}/tools/mcp`, { body: input }),
    toggleMcpServer: (input: {
      readonly scope: "global" | "project";
      readonly projectCwd?: string;
      readonly name: string;
      readonly enabled: boolean;
    }) => requestJson<FridayMcpServerView>("PUT", `${base}/tools/mcp/toggle`, { body: input }),
    deleteMcpServer: (input: {
      readonly scope: "global" | "project";
      readonly projectCwd?: string;
      readonly name: string;
    }) => requestJson<{ readonly ok: true }>("DELETE", `${base}/tools/mcp`, { body: input }),
    toggleAddon: (input: { readonly id: string; readonly enabled: boolean }) =>
      requestJson<FridayAddonEntry>("PUT", `${base}/tools/addons`, { body: input }),
    toggleSkill: (input: {
      readonly name: string;
      readonly source: "bundled" | "omo" | "user" | "project";
      readonly path?: string;
      readonly enabled: boolean;
    }) =>
      requestJson<{ readonly name: string; readonly source: string; readonly enabled: boolean }>(
        "PUT",
        `${base}/tools/skills`,
        { body: input },
      ),
    searchPiPackages: (query?: string) =>
      requestJson<FridayPiPackageSearchResult>(
        "GET",
        `${base}/tools/packages/search`,
        query?.trim() ? { query: { query: query.trim() } } : {},
      ),
    installPiPackage: (input: { readonly packageName: string; readonly version?: string }) =>
      requestJson<FridayPiPackageEntry>("POST", `${base}/tools/packages/install`, { body: input }),
    removePiPackage: (input: { readonly source: string }) =>
      requestJson<{ readonly ok: true }>("DELETE", `${base}/tools/packages`, { body: input }),
    shareMcpServer: (input: { readonly name: string; readonly shared: boolean }) =>
      requestJson<{ readonly name: string; readonly shared: boolean }>(
        "PUT",
        `${base}/tools/mcp/share`,
        { body: input },
      ),
  };
};

export const fridayApi = {
  listAuthProviders: () => requestJson<readonly FridayAuthProvider[]>("GET", "/auth/providers"),
  saveApiKey: (input: {
    readonly providerId: string;
    readonly apiKey: string;
    readonly baseUrl?: string;
  }) =>
    requestJson<{ readonly ok: true; readonly providerId: string; readonly maskedKey: string }>(
      "POST",
      "/auth/api-key",
      { body: input },
    ),
  verifyApiKey: (input: {
    readonly providerId: string;
    readonly apiKey?: string;
    readonly baseUrl?: string;
  }) => requestJson<FridayVerifyResult>("POST", "/auth/verify", { body: input }),
  removeProviderAuth: (providerId: string) =>
    requestJson<{ readonly ok: true }>(
      "DELETE",
      `/auth/provider/${encodeURIComponent(providerId)}`,
    ),
  startOAuthLogin: (providerId: string) =>
    requestJson<FridayOAuthSession>("POST", "/auth/oauth/start", { body: { providerId } }),
  getOAuthSession: (sessionId: string) =>
    requestJson<FridayOAuthSession>("GET", `/auth/oauth/${encodeURIComponent(sessionId)}`),
  cancelOAuthSession: (sessionId: string) =>
    requestJson<FridayOAuthSession>("DELETE", `/auth/oauth/${encodeURIComponent(sessionId)}`),
  listCustomServers: () =>
    requestJson<readonly FridayCustomServer[]>("GET", "/auth/custom-servers"),
  listModelsJsonProviders: () => requestJson<FridayModelsJsonCatalog>("GET", "/auth/models-json"),
  upsertCustomServer: (input: {
    readonly id: string;
    readonly name?: string;
    readonly baseUrl: string;
    readonly api: "openai-compatible" | "anthropic-compatible" | "ollama";
    readonly apiKey?: string;
    readonly models?: readonly FridayCustomModel[];
  }) => requestJson<FridayCustomServer>("POST", "/auth/custom-servers", { body: input }),
  removeCustomServer: (id: string) =>
    requestJson<{ readonly ok: true }>("DELETE", `/auth/custom-servers/${encodeURIComponent(id)}`),
  testCustomServer: (id: string) =>
    requestJson<FridayVerifyResult>("POST", `/auth/custom-servers/${encodeURIComponent(id)}/test`),

  getCodexBarOverview: (forceRefresh = false) =>
    requestJson<FridayCodexBarOverview>("GET", "/usage/codexbar", {
      query: { forceRefresh: forceRefresh ? "true" : "false" },
    }),
  openCodexBar: () => requestJson<{ readonly ok: true }>("POST", "/usage/codexbar/open"),

  getModelRouting: (forceRefresh = false) =>
    requestJson<FridayModelRouting>("GET", "/models/routing", {
      query: { forceRefresh: forceRefresh ? "true" : "false" },
    }),
  saveModelRouting: (patch: Partial<Omit<FridayModelRouting, "models" | "modelsError">>) =>
    requestJson<Omit<FridayModelRouting, "models" | "modelsError">>("PUT", "/models/routing", {
      body: patch,
    }),

  getEngineStatus: () => requestJson<FridayEngineStatus>("GET", "/engine/status"),
  syncEngine: (updateUpstream: boolean) =>
    requestJson<FridayEngineStatus>("POST", "/engine/sync", { body: { updateUpstream } }),

  listMemoryStores: () => requestJson<readonly FridayMemoryStore[]>("GET", "/memory/stores"),
  listMemoryTree: (storeId: string) =>
    requestJson<readonly FridayMemoryTreeEntry[]>("GET", "/memory/tree", { query: { storeId } }),
  readMemoryFile: (storeId: string, path: string) =>
    requestJson<{ readonly path: string; readonly content: string }>("GET", "/memory/file", {
      query: { storeId, path },
    }),
  writeMemoryFile: (storeId: string, path: string, content: string) =>
    requestJson<{ readonly path: string }>("PUT", "/memory/file", {
      body: { storeId, path, content },
    }),
  searchMemory: (storeId: string, query: string) =>
    requestJson<readonly FridayMemorySearchHit[]>("GET", "/memory/search", {
      query: { storeId, query },
    }),
  getMemoryHistory: (storeId: string) =>
    requestJson<readonly FridayMemoryCommit[]>("GET", "/memory/history", { query: { storeId } }),

  getComputerUseStatus: () => requestJson<FridayComputerUseStatus>("GET", "/computer-use/status"),
  updateSafetyGates: (patch: Partial<FridaySafetyGates>) =>
    requestJson<FridayComputerUseStatus>("PUT", "/computer-use/gates", { body: patch }),
  controlComputerUse: (input: {
    readonly action: "start" | "pause" | "resume" | "stop" | "capture" | "approve" | "deny";
    readonly goal?: string;
    readonly note?: string;
  }) => requestJson<FridayComputerUseStatus>("POST", "/computer-use/session", { body: input }),

  getCloudRelayStatus: () => requestJson<FridayCloudRelayStatus>("GET", "/cloud-relay/status"),
  setCloudRelayEnabled: (enabled: boolean) =>
    requestJson<FridayCloudRelayStatus>("PUT", "/cloud-relay", { body: { enabled } }),
  createCloudRelayPairing: () => requestJson<FridayCloudPairingResult>("POST", "/cloud-relay/pair"),
  rotateCloudRelayKey: () => requestJson<FridayCloudRelayStatus>("POST", "/cloud-relay/rotate"),
} as const;
