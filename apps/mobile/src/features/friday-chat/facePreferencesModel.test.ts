import { describe, expect, it } from "vite-plus/test";

import {
  changeFacePreferences,
  DEFAULT_FACE_PREFERENCES,
  parseFacePreferences,
  reconcileFacePreferences,
  type FacePreferences,
} from "./facePreferencesModel";

// oxlint-disable-next-line t3code/no-sparkles-icon -- an eye avatar's name in the synced settings, not an icon
const mac: FacePreferences = { avatar: "sparkle", color: "lavender", mood: "sassy", updated: 200 };
const phone: FacePreferences = { avatar: "pixel", color: "amber", mood: "calm", updated: 100 };

describe("parseFacePreferences", () => {
  it("accepts what the context service stores and refuses values it would refuse", () => {
    expect(parseFacePreferences(mac)).toEqual(mac);
    expect(parseFacePreferences({ ...mac, avatar: "robot" })).toBeNull();
    expect(parseFacePreferences({ ...mac, color: "neon" })).toBeNull();
    expect(parseFacePreferences({ ...mac, mood: "angry" })).toBeNull();
    expect(parseFacePreferences({ ...mac, updated: -1 })).toBeNull();
    expect(parseFacePreferences(null)).toBeNull();
  });
});

describe("reconcileFacePreferences", () => {
  it("takes the cloud's settings when the Mac changed them last", () => {
    expect(reconcileFacePreferences(phone, mac)).toEqual({ apply: mac });
  });

  it("sends this phone's settings when it changed them last", () => {
    const newer = { ...phone, updated: 300 };
    expect(reconcileFacePreferences(newer, mac)).toEqual({ push: newer });
  });

  it("does nothing when both hold the same change", () => {
    expect(reconcileFacePreferences(mac, mac)).toEqual({});
  });

  it("seeds the cloud with a choice made on this phone when the cloud holds nothing", () => {
    expect(reconcileFacePreferences(phone, null)).toEqual({ push: phone });
  });

  it("never uploads defaults nobody picked, so they cannot outdate the Mac's older choice", () => {
    expect(reconcileFacePreferences(DEFAULT_FACE_PREFERENCES, null)).toEqual({});
  });
});

describe("changeFacePreferences", () => {
  it("changes one setting and always moves the time forward, even on a slow clock", () => {
    expect(changeFacePreferences(mac, { color: "mint" }, 900)).toEqual({
      ...mac,
      color: "mint",
      updated: 900,
    });
    const behind = changeFacePreferences(mac, { mood: "calm" }, 50);
    expect(behind.mood).toBe("calm");
    expect(behind.updated).toBeGreaterThan(mac.updated);
  });
});
