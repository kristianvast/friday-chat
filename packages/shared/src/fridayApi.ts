import type {
  FridayModelPad,
  FridayModelPadLabels,
  FridayModelRouting,
  FridayOmoModel,
  FridayResolvedModelProfile,
  FridayThinkingLevel,
  ModelPadAxisId,
} from "./fridayModelLanes.ts";

export type {
  FridayModelPad,
  FridayModelPadLabels,
  FridayModelRouting,
  FridayOmoModel,
  FridayResolvedModelProfile,
  FridayThinkingLevel,
  ModelPadAxisId,
};

export type FridayAgent = "complex" | "casual";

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

export interface FridayVerifyResult {
  readonly ok: boolean;
  readonly status: number | null;
  readonly detail: string;
  readonly modelsCount?: number;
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

export type FridayRequestFn = <T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options?: {
    readonly query?: Record<string, string>;
    readonly body?: unknown;
  },
) => Promise<T>;

export function createFridayToolsClient(request: FridayRequestFn, agent: FridayAgent) {
  const base = agent === "casual" ? "/casual" : "";
  return {
    getToolsOverview: (projectCwd?: string) =>
      request<FridayToolsOverview>(
        "GET",
        `${base}/tools/overview`,
        projectCwd ? { query: { projectCwd } } : {},
      ),
    upsertMcpServer: (input: {
      readonly scope: "global" | "project";
      readonly projectCwd?: string;
      readonly name: string;
      readonly config: Readonly<Record<string, unknown>>;
    }) => request<FridayMcpServerView>("POST", `${base}/tools/mcp`, { body: input }),
    toggleMcpServer: (input: {
      readonly scope: "global" | "project";
      readonly projectCwd?: string;
      readonly name: string;
      readonly enabled: boolean;
    }) => request<FridayMcpServerView>("PUT", `${base}/tools/mcp/toggle`, { body: input }),
    deleteMcpServer: (input: {
      readonly scope: "global" | "project";
      readonly projectCwd?: string;
      readonly name: string;
    }) => request<{ readonly ok: true }>("DELETE", `${base}/tools/mcp`, { body: input }),
    toggleAddon: (input: { readonly id: string; readonly enabled: boolean }) =>
      request<FridayAddonEntry>("PUT", `${base}/tools/addons`, { body: input }),
    toggleSkill: (input: {
      readonly name: string;
      readonly source: "bundled" | "omo" | "user" | "project";
      readonly path?: string;
      readonly enabled: boolean;
    }) =>
      request<{ readonly name: string; readonly source: string; readonly enabled: boolean }>(
        "PUT",
        `${base}/tools/skills`,
        { body: input },
      ),
    searchPiPackages: (query?: string) =>
      request<FridayPiPackageSearchResult>(
        "GET",
        `${base}/tools/packages/search`,
        query?.trim() ? { query: { query: query.trim() } } : {},
      ),
    installPiPackage: (input: { readonly packageName: string; readonly version?: string }) =>
      request<FridayPiPackageEntry>("POST", `${base}/tools/packages/install`, { body: input }),
    removePiPackage: (input: { readonly source: string }) =>
      request<{ readonly ok: true }>("DELETE", `${base}/tools/packages`, { body: input }),
    shareMcpServer: (input: { readonly name: string; readonly shared: boolean }) =>
      request<{ readonly name: string; readonly shared: boolean }>(
        "PUT",
        `${base}/tools/mcp/share`,
        { body: input },
      ),
  };
}

export function createFridayModelsClient(request: FridayRequestFn) {
  return {
    listAuthProviders: () => request<readonly FridayAuthProvider[]>("GET", "/auth/providers"),
    saveApiKey: (input: {
      readonly providerId: string;
      readonly apiKey: string;
      readonly baseUrl?: string;
    }) =>
      request<{ readonly ok: true; readonly providerId: string; readonly maskedKey: string }>(
        "POST",
        "/auth/api-key",
        { body: input },
      ),
    verifyApiKey: (input: {
      readonly providerId: string;
      readonly apiKey?: string;
      readonly baseUrl?: string;
    }) => request<FridayVerifyResult>("POST", "/auth/verify", { body: input }),
    removeProviderAuth: (providerId: string) =>
      request<{ readonly ok: true }>("DELETE", `/auth/provider/${encodeURIComponent(providerId)}`),
    listModelsJsonProviders: () => request<FridayModelsJsonCatalog>("GET", "/auth/models-json"),
    getCodexBarOverview: (forceRefresh = false) =>
      request<FridayCodexBarOverview>("GET", "/usage/codexbar", {
        query: { forceRefresh: forceRefresh ? "true" : "false" },
      }),
    getModelRouting: (forceRefresh = false) =>
      request<FridayModelRouting>("GET", "/models/routing", {
        query: { forceRefresh: forceRefresh ? "true" : "false" },
      }),
    saveModelRouting: (patch: Partial<Omit<FridayModelRouting, "models" | "modelsError">>) =>
      request<Omit<FridayModelRouting, "models" | "modelsError">>("PUT", "/models/routing", {
        body: patch,
      }),
  };
}
