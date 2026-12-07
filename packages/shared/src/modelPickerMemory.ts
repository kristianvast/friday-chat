export type ModelPickerMode = "profile" | "specific";

export interface ModelPickerViewMemory {
  readonly mode?: ModelPickerMode;
  readonly providerTab?: string | null;
  readonly favoritesOnly?: boolean;
  readonly showLegacy?: boolean;
}

export interface ModelPickerMemoryScope {
  readonly sessionKey?: string | null;
  readonly projectKey?: string | null;
}

export interface ModelPickerMemoryStore {
  readonly bySession: Readonly<Record<string, ModelPickerViewMemory>>;
  readonly byProject: Readonly<Record<string, ModelPickerViewMemory>>;
  readonly last?: ModelPickerViewMemory;
}

export const EMPTY_MODEL_PICKER_MEMORY_STORE: ModelPickerMemoryStore = {
  bySession: {},
  byProject: {},
};

const MAX_SESSION_ENTRIES = 200;
const MAX_PROJECT_ENTRIES = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeScopeKey(key: string | null | undefined): string | null {
  if (typeof key !== "string") return null;
  const trimmed = key.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeViewMemory(raw: unknown): ModelPickerViewMemory | null {
  if (!isRecord(raw)) return null;
  const mode = raw.mode === "profile" || raw.mode === "specific" ? raw.mode : undefined;
  const providerTab =
    raw.providerTab === null
      ? null
      : typeof raw.providerTab === "string" && raw.providerTab.trim().length > 0
        ? raw.providerTab.trim()
        : undefined;
  const favoritesOnly = typeof raw.favoritesOnly === "boolean" ? raw.favoritesOnly : undefined;
  const showLegacy = typeof raw.showLegacy === "boolean" ? raw.showLegacy : undefined;
  if (
    mode === undefined &&
    providerTab === undefined &&
    favoritesOnly === undefined &&
    showLegacy === undefined
  ) {
    return null;
  }
  return {
    ...(mode !== undefined ? { mode } : {}),
    ...(providerTab !== undefined ? { providerTab } : {}),
    ...(favoritesOnly !== undefined ? { favoritesOnly } : {}),
    ...(showLegacy !== undefined ? { showLegacy } : {}),
  };
}

function normalizeRecordMap(
  raw: unknown,
  limit: number,
): Readonly<Record<string, ModelPickerViewMemory>> {
  if (!isRecord(raw)) return {};
  const entries: Array<readonly [string, ModelPickerViewMemory]> = [];
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = normalizeScopeKey(rawKey);
    const normalized = normalizeViewMemory(rawValue);
    if (key && normalized) entries.push([key, normalized]);
  }
  return Object.fromEntries(entries.slice(-limit));
}

export function normalizeModelPickerMemoryStore(raw: unknown): ModelPickerMemoryStore {
  if (!isRecord(raw)) return EMPTY_MODEL_PICKER_MEMORY_STORE;
  const last = normalizeViewMemory(raw.last);
  return {
    bySession: normalizeRecordMap(raw.bySession, MAX_SESSION_ENTRIES),
    byProject: normalizeRecordMap(raw.byProject, MAX_PROJECT_ENTRIES),
    ...(last ? { last } : {}),
  };
}

function mergeViewMemory(
  base: ModelPickerViewMemory | undefined,
  patch: ModelPickerViewMemory,
): ModelPickerViewMemory {
  return {
    ...base,
    ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
    ...(patch.providerTab !== undefined ? { providerTab: patch.providerTab } : {}),
    ...(patch.favoritesOnly !== undefined ? { favoritesOnly: patch.favoritesOnly } : {}),
    ...(patch.showLegacy !== undefined ? { showLegacy: patch.showLegacy } : {}),
  };
}

function viewMemoryEquals(
  a: ModelPickerViewMemory | undefined,
  b: ModelPickerViewMemory | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.mode === b.mode &&
    a.providerTab === b.providerTab &&
    a.favoritesOnly === b.favoritesOnly &&
    a.showLegacy === b.showLegacy
  );
}

function upsertBounded(
  record: Readonly<Record<string, ModelPickerViewMemory>>,
  key: string,
  value: ModelPickerViewMemory,
  limit: number,
): Readonly<Record<string, ModelPickerViewMemory>> {
  const entries = Object.entries(record).filter(([existingKey]) => existingKey !== key);
  entries.push([key, value]);
  return Object.fromEntries(entries.slice(-limit));
}

export function readModelPickerMemory(
  store: ModelPickerMemoryStore,
  scope: ModelPickerMemoryScope | undefined,
): ModelPickerViewMemory {
  const projectKey = normalizeScopeKey(scope?.projectKey);
  const sessionKey = normalizeScopeKey(scope?.sessionKey);
  const fromLast = store.last ?? {};
  const fromProject = projectKey ? store.byProject[projectKey] : undefined;
  const fromSession = sessionKey ? store.bySession[sessionKey] : undefined;
  return mergeViewMemory(mergeViewMemory(fromLast, fromProject ?? {}), fromSession ?? {});
}

export function writeModelPickerMemory(
  store: ModelPickerMemoryStore,
  scope: ModelPickerMemoryScope | undefined,
  patch: ModelPickerViewMemory,
  limits: { readonly maxSessions?: number; readonly maxProjects?: number } = {},
): ModelPickerMemoryStore {
  const normalizedPatch = normalizeViewMemory(patch);
  if (!normalizedPatch) return store;
  const sessionKey = normalizeScopeKey(scope?.sessionKey);
  const projectKey = normalizeScopeKey(scope?.projectKey);
  const maxSessions = limits.maxSessions ?? MAX_SESSION_ENTRIES;
  const maxProjects = limits.maxProjects ?? MAX_PROJECT_ENTRIES;

  const nextLast = mergeViewMemory(store.last, normalizedPatch);
  const nextSessionEntry = sessionKey
    ? mergeViewMemory(store.bySession[sessionKey], normalizedPatch)
    : undefined;
  const nextProjectEntry = projectKey
    ? mergeViewMemory(store.byProject[projectKey], normalizedPatch)
    : undefined;

  const sessionUnchanged =
    !sessionKey || viewMemoryEquals(store.bySession[sessionKey], nextSessionEntry);
  const projectUnchanged =
    !projectKey || viewMemoryEquals(store.byProject[projectKey], nextProjectEntry);
  const lastUnchanged = viewMemoryEquals(store.last, nextLast);

  if (sessionUnchanged && projectUnchanged && lastUnchanged) {
    return store;
  }

  return {
    bySession:
      sessionKey && nextSessionEntry
        ? upsertBounded(store.bySession, sessionKey, nextSessionEntry, maxSessions)
        : store.bySession,
    byProject:
      projectKey && nextProjectEntry
        ? upsertBounded(store.byProject, projectKey, nextProjectEntry, maxProjects)
        : store.byProject,
    last: nextLast,
  };
}
