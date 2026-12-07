// oxlint-disable-next-line t3code/no-sparkles-icon -- an eye avatar's name in the synced settings, not an icon
export const EYE_AVATARS = ["classic", "glow", "sparkle", "pixel", "beads"] as const;
export const EYE_COLOR_NAMES = ["white", "mint", "sky", "lavender", "pink", "amber"] as const;
export const FACE_MOODS = ["happy", "playful", "calm", "sassy"] as const;

export type EyeAvatar = (typeof EYE_AVATARS)[number];
export type EyeColor = (typeof EYE_COLOR_NAMES)[number];
export type FaceMood = (typeof FACE_MOODS)[number];

export interface FacePreferences {
  readonly avatar: EyeAvatar;
  readonly color: EyeColor;
  readonly mood: FaceMood;
  /** Seconds since 1970 of the last change; the newest change wins across devices. */
  readonly updated: number;
}

export type Rgb = readonly [number, number, number];

/** The same shades as `EyeColor` in FRIDAY's FridayFaceModels.swift. */
export const EYE_COLORS: Record<
  EyeColor,
  {
    readonly eye: Rgb;
    readonly darkAccent: Rgb;
    readonly lightAccent: Rgb;
    readonly tint: Rgb;
    readonly deepOrb: Rgb;
  }
> = {
  white: {
    eye: [1, 1, 1],
    darkAccent: [0.95, 0.96, 0.98],
    lightAccent: [0.12, 0.14, 0.16],
    tint: [0.68, 0.71, 0.76],
    deepOrb: [0.48, 0.52, 0.58],
  },
  mint: {
    eye: [0.45, 0.95, 0.78],
    darkAccent: [0.45, 0.95, 0.78],
    lightAccent: [0.04, 0.45, 0.3],
    tint: [0.45, 0.95, 0.78],
    deepOrb: [0.16, 0.68, 0.44],
  },
  sky: {
    eye: [0.45, 0.75, 1],
    darkAccent: [0.45, 0.75, 1],
    lightAccent: [0.06, 0.38, 0.72],
    tint: [0.45, 0.75, 1],
    deepOrb: [0.14, 0.46, 0.86],
  },
  lavender: {
    eye: [0.74, 0.62, 1],
    darkAccent: [0.74, 0.62, 1],
    lightAccent: [0.4, 0.24, 0.78],
    tint: [0.74, 0.62, 1],
    deepOrb: [0.44, 0.28, 0.86],
  },
  pink: {
    eye: [1, 0.55, 0.72],
    darkAccent: [1, 0.55, 0.72],
    lightAccent: [0.74, 0.14, 0.4],
    tint: [1, 0.55, 0.72],
    deepOrb: [0.82, 0.24, 0.5],
  },
  amber: {
    eye: [1, 0.76, 0.32],
    darkAccent: [1, 0.76, 0.32],
    lightAccent: [0.62, 0.35, 0.02],
    tint: [1, 0.76, 0.32],
    deepOrb: [0.84, 0.46, 0.1],
  },
};

export const DEFAULT_FACE_PREFERENCES: FacePreferences = {
  avatar: "classic",
  color: "white",
  mood: "happy",
  updated: 0,
};

const isOneOf = <T extends string>(values: ReadonlyArray<T>, value: unknown): value is T =>
  typeof value === "string" && (values as ReadonlyArray<string>).includes(value);

export function parseFacePreferences(value: unknown): FacePreferences | null {
  if (typeof value !== "object" || value === null) return null;
  const { avatar, color, mood, updated } = value as Record<string, unknown>;
  if (!isOneOf(EYE_AVATARS, avatar) || !isOneOf(EYE_COLOR_NAMES, color)) return null;
  if (!isOneOf(FACE_MOODS, mood)) return null;
  if (typeof updated !== "number" || !Number.isFinite(updated) || updated < 0) return null;
  return { avatar, color, mood, updated };
}

export function changeFacePreferences(
  current: FacePreferences,
  change: Partial<Pick<FacePreferences, "avatar" | "color" | "mood">>,
  nowSeconds: number,
): FacePreferences {
  return { ...current, ...change, updated: Math.max(nowSeconds, current.updated + 0.001) };
}

export function reconcileFacePreferences(
  local: FacePreferences,
  remote: FacePreferences | null,
  nowSeconds: number,
): { readonly apply?: FacePreferences; readonly push?: FacePreferences } {
  if (remote === null) {
    return { push: local.updated === 0 ? { ...local, updated: nowSeconds } : local };
  }
  if (remote.updated > local.updated) return { apply: remote };
  if (local.updated > remote.updated) return { push: local };
  return {};
}
