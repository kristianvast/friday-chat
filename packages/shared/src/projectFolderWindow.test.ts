// @effect-diagnostics globalDate:off -- A fixed instant keeps calendar-window assertions deterministic.
import { describe, expect, it } from "vite-plus/test";
import { applyProjectFolderWindow } from "./projectFolderWindow.ts";

describe("projectFolderWindow", () => {
  const nowMs = new Date("2026-12-04T15:00:00Z").getTime();
  const makeThread = (id: string, hoursAgo: number) => ({
    id,
    updatedAtMs: nowMs - hoursAgo * 3600 * 1000,
  });

  it("lists today's 10 newest threads first and offers Show all of today when >10 exist", () => {
    const todayThreads = Array.from({ length: 12 }, (_, i) => makeThread(`t${i}`, i * 0.5));
    const res = applyProjectFolderWindow(todayThreads, {
      requestedStep: 0,
      nowMs,
      getUpdatedAtMs: (t) => t.updatedAtMs,
      getKey: (t) => t.id,
    });
    expect(res.visible).toHaveLength(10);
    expect(res.hiddenCount).toBe(2);
    expect(res.nextWindowDays).toBe(0);
    expect(res.nextStep).toBe(1);
    expect(res.canShowLess).toBe(false);
  });

  it("skips the extra today step when <=10 threads exist today and widens to 2 days", () => {
    const items = [makeThread("today1", 1), makeThread("yesterday", 30)];
    const res = applyProjectFolderWindow(items, {
      requestedStep: 0,
      nowMs,
      getUpdatedAtMs: (t) => t.updatedAtMs,
      getKey: (t) => t.id,
    });
    expect(res.visible.map((t) => t.id)).toEqual(["today1"]);
    expect(res.hiddenCount).toBe(1);
    expect(res.nextWindowDays).toBe(2);
    expect(res.nextStep).toBe(2);
  });

  it("always keeps the selected thread visible even outside the window", () => {
    const items = [makeThread("today1", 1), makeThread("old", 240)];
    const res = applyProjectFolderWindow(items, {
      requestedStep: 0,
      nowMs,
      getUpdatedAtMs: (t) => t.updatedAtMs,
      getKey: (t) => t.id,
      alwaysIncludeKey: "old",
    });
    expect(res.visible.map((t) => t.id)).toEqual(["today1", "old"]);
    expect(res.hiddenCount).toBe(0);
    expect(res.nextWindowDays).toBeNull();
  });
});
