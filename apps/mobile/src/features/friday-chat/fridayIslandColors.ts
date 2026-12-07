import { EYE_COLORS, type EyeColor, type Rgb } from "./facePreferencesModel";

export type FridayIslandScheme = "light" | "dark";

const css = ([r, g, b]: Rgb, alpha = 1): string => {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return alpha >= 1
    ? `rgb(${c(r)}, ${c(g)}, ${c(b)})`
    : `rgba(${c(r)}, ${c(g)}, ${c(b)}, ${alpha})`;
};

const blend = (base: Rgb, toward: Rgb, amount: number): Rgb => [
  base[0] + (toward[0] - base[0]) * amount,
  base[1] + (toward[1] - base[1]) * amount,
  base[2] + (toward[2] - base[2]) * amount,
];

// The same bases and blend amounts as ChatTheme.swift in FRIDAY's FridayChat package.
export function fridayIslandColors(color: EyeColor, scheme: FridayIslandScheme) {
  const eye = EYE_COLORS[color];
  const dark = scheme === "dark";
  const accent = dark ? eye.darkAccent : eye.lightAccent;
  const tinted = (darkBase: Rgb, darkAmount: number, lightBase: Rgb, lightAmount: number) =>
    dark ? blend(darkBase, eye.tint, darkAmount) : blend(lightBase, eye.tint, lightAmount);
  const glass = tinted([0.06, 0.064, 0.07], 0.055, [0.972, 0.976, 0.98], 0.045);
  const danger: Rgb = dark ? [1, 0.604, 0.541] : [0.765, 0.157, 0.157];
  const amber: Rgb = dark ? [0.984, 0.753, 0.188] : [0.62, 0.35, 0.02];
  return {
    background: css(tinted([0.032, 0.034, 0.038], 0.025, [0.966, 0.97, 0.974], 0.035)),
    canvasElevated: css(tinted([0.052, 0.055, 0.06], 0.035, [0.934, 0.94, 0.946], 0.045)),
    surface: css(tinted([0.072, 0.076, 0.082], 0.045, [0.988, 0.99, 0.992], 0.02)),
    surfaceSubtle: css(
      tinted([0.082, 0.088, 0.094], 0.055, [0.916, 0.922, 0.93], 0.055),
      dark ? 0.88 : 0.92,
    ),
    glassFill: css(glass, 0.78),
    glassProminent: css(glass, 0.86),
    userBubble: css(
      tinted([0.094, 0.1, 0.11], 0.11, [0.888, 0.896, 0.906], 0.12),
      dark ? 0.94 : 0.96,
    ),
    eyeHousing: css(tinted([0.044, 0.048, 0.054], 0.04, [0.06, 0.066, 0.074], 0.05), 0.96),
    eyeInk: "#080A0D",
    eye: css(eye.eye),
    accent: css(accent),
    accentDeep: css(eye.deepOrb),
    accentSoft: css(accent, dark ? 0.14 : 0.11),
    accentGlow: css(accent, dark ? 0.24 : 0.2),
    onAccent: dark ? css([0.05, 0.06, 0.08]) : "#FFFFFF",
    hairline: css(accent, dark ? 0.18 : 0.2),
    hairlineStrong: css(accent, dark ? 0.36 : 0.38),
    rimSubtle: dark ? "rgba(255, 255, 255, 0.10)" : "rgba(0, 0, 0, 0.08)",
    inkPrimary: css(dark ? [0.955, 0.962, 0.968] : [0.06, 0.07, 0.08]),
    inkSecondary: css(dark ? [0.7, 0.725, 0.745] : [0.24, 0.265, 0.285]),
    inkMuted: css(dark ? [0.545, 0.575, 0.6] : [0.35, 0.38, 0.405]),
    amber: css(amber),
    amberSoft: css(amber, 0.14),
    amberBorder: css(amber, 0.36),
    danger: css(danger),
    dangerSoft: css(danger, 0.12),
    dangerBorder: css(danger, 0.38),
    scrim: dark ? "rgba(0, 0, 0, 0.48)" : "rgba(0, 0, 0, 0.28)",
  } as const;
}

export type FridayIslandColors = ReturnType<typeof fridayIslandColors>;
