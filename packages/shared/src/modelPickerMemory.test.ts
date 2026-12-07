import { describe, expect, it } from "vite-plus/test";

import {
  EMPTY_MODEL_PICKER_MEMORY_STORE,
  normalizeModelPickerMemoryStore,
  readModelPickerMemory,
  writeModelPickerMemory,
} from "./modelPickerMemory.ts";

describe("modelPickerMemory", () => {
  it("resolves session over project over global fallback while merging orthogonal fields", () => {
    let store = EMPTY_MODEL_PICKER_MEMORY_STORE;
    store = writeModelPickerMemory(
      store,
      { projectKey: "env:proj-a", sessionKey: "env:thread-1" },
      { mode: "specific", providerTab: "sub:anthropic" },
    );
    store = writeModelPickerMemory(
      store,
      { projectKey: "env:proj-b", sessionKey: "env:thread-2" },
      { mode: "profile", providerTab: "sub:openai" },
    );
    store = writeModelPickerMemory(
      store,
      { projectKey: "env:proj-a", sessionKey: "env:thread-3" },
      { mode: "profile" },
    );

    expect(
      readModelPickerMemory(store, { projectKey: "env:proj-a", sessionKey: "env:thread-1" }),
    ).toEqual({
      mode: "specific",
      providerTab: "sub:anthropic",
    });

    expect(
      readModelPickerMemory(store, { projectKey: "env:proj-a", sessionKey: "env:thread-3" }),
    ).toEqual({
      mode: "profile",
      providerTab: "sub:anthropic",
    });

    expect(
      readModelPickerMemory(store, { projectKey: "env:proj-b", sessionKey: "env:thread-new" }),
    ).toEqual({
      mode: "profile",
      providerTab: "sub:openai",
    });

    expect(
      readModelPickerMemory(store, { projectKey: "env:proj-c", sessionKey: "env:thread-c" }),
    ).toEqual({
      mode: "profile",
      providerTab: "sub:openai",
    });
  });

  it("preserves explicit null providerTab to represent All providers on mobile", () => {
    let store = writeModelPickerMemory(
      EMPTY_MODEL_PICKER_MEMORY_STORE,
      { projectKey: "env:p1", sessionKey: "env:t1" },
      { providerTab: "codex", favoritesOnly: true, showLegacy: true },
    );
    store = writeModelPickerMemory(
      store,
      { projectKey: "env:p1", sessionKey: "env:t1" },
      { providerTab: null, favoritesOnly: false },
    );

    expect(readModelPickerMemory(store, { projectKey: "env:p1", sessionKey: "env:t1" })).toEqual({
      providerTab: null,
      favoritesOnly: false,
      showLegacy: true,
    });
  });

  it("evicts oldest session and project entries beyond configured bounds", () => {
    let store = EMPTY_MODEL_PICKER_MEMORY_STORE;
    store = writeModelPickerMemory(
      store,
      { projectKey: "p1", sessionKey: "s1" },
      { mode: "profile" },
      { maxSessions: 2, maxProjects: 2 },
    );
    store = writeModelPickerMemory(
      store,
      { projectKey: "p2", sessionKey: "s2" },
      { mode: "specific" },
      { maxSessions: 2, maxProjects: 2 },
    );
    store = writeModelPickerMemory(
      store,
      { projectKey: "p3", sessionKey: "s3" },
      { mode: "profile" },
      { maxSessions: 2, maxProjects: 2 },
    );

    expect(Object.keys(store.bySession)).toEqual(["s2", "s3"]);
    expect(Object.keys(store.byProject)).toEqual(["p2", "p3"]);
  });

  it("sanitizes malformed persisted data and drops invalid fields", () => {
    const normalized = normalizeModelPickerMemoryStore({
      bySession: {
        "env:t1": { mode: "profile", providerTab: "sub:anthropic", favoritesOnly: "yes" },
        "env:bad": { mode: "bogus", providerTab: "   " },
        "": { mode: "specific" },
      },
      byProject: {
        "env:p1": { mode: "specific", providerTab: null, showLegacy: true },
      },
      last: { mode: "invalid", providerTab: "favorites" },
    });

    expect(normalized).toEqual({
      bySession: {
        "env:t1": { mode: "profile", providerTab: "sub:anthropic" },
      },
      byProject: {
        "env:p1": { mode: "specific", providerTab: null, showLegacy: true },
      },
      last: { providerTab: "favorites" },
    });
    expect(normalizeModelPickerMemoryStore("corrupt")).toEqual(EMPTY_MODEL_PICKER_MEMORY_STORE);
  });

  it("returns the same store reference when a write changes nothing", () => {
    const initial = writeModelPickerMemory(
      EMPTY_MODEL_PICKER_MEMORY_STORE,
      { projectKey: "p1", sessionKey: "s1" },
      { mode: "profile", providerTab: "all" },
    );
    const unchanged = writeModelPickerMemory(
      initial,
      { projectKey: "p1", sessionKey: "s1" },
      { mode: "profile", providerTab: "all" },
    );
    expect(unchanged).toBe(initial);
  });
});
