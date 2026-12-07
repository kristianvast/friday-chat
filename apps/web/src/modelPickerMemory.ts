import {
  EMPTY_MODEL_PICKER_MEMORY_STORE,
  normalizeModelPickerMemoryStore,
  readModelPickerMemory,
  writeModelPickerMemory,
  type ModelPickerMemoryScope,
  type ModelPickerMemoryStore,
  type ModelPickerViewMemory,
} from "@t3tools/shared/modelPickerMemory";

export const MODEL_PICKER_MEMORY_STORAGE_KEY = "friday:model-picker-memory:v1";

let fallbackStore: ModelPickerMemoryStore = EMPTY_MODEL_PICKER_MEMORY_STORE;

function readStore(): ModelPickerMemoryStore {
  if (typeof window === "undefined") return fallbackStore;
  try {
    const raw = window.localStorage.getItem(MODEL_PICKER_MEMORY_STORAGE_KEY);
    if (!raw) return fallbackStore;
    const parsed = normalizeModelPickerMemoryStore(JSON.parse(raw));
    fallbackStore = parsed;
    return parsed;
  } catch {
    return fallbackStore;
  }
}

function writeStore(store: ModelPickerMemoryStore): void {
  fallbackStore = store;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MODEL_PICKER_MEMORY_STORAGE_KEY, JSON.stringify(store));
  } catch {
    return;
  }
}

export function getRememberedModelPickerView(
  scope: ModelPickerMemoryScope | undefined,
): ModelPickerViewMemory {
  return readModelPickerMemory(readStore(), scope);
}

export function rememberModelPickerView(
  scope: ModelPickerMemoryScope | undefined,
  patch: ModelPickerViewMemory,
): void {
  const current = readStore();
  const next = writeModelPickerMemory(current, scope, patch);
  if (next !== current) {
    writeStore(next);
  }
}
