import { useFonts } from "expo-font";
import { Platform, type TextStyle } from "react-native";

export const FRIDAY_DOTO_FONT_FAMILY = "Doto";

export const FRIDAY_ISLAND_COLORS = {
  background: "#08090B",
  canvasElevated: "#0D0E11",
  surface: "#121417",
  surfaceSubtle: "rgba(21, 24, 28, 0.88)",
  glassFill: "rgba(15, 18, 21, 0.78)",
  glassProminent: "rgba(18, 22, 25, 0.86)",
  userBubble: "rgba(23, 30, 27, 0.94)",
  eyeHousing: "#0B0C0E",
  eyeInk: "#080A0D",
  eyeWhite: "#F4F6FA",
  mint: "#ADFAA7",
  mintDeep: "#29AD70",
  mintSoft: "rgba(173, 250, 167, 0.14)",
  mintGlow: "rgba(173, 250, 167, 0.24)",
  onMint: "#0D0F14",
  hairline: "rgba(173, 250, 167, 0.18)",
  hairlineStrong: "rgba(173, 250, 167, 0.36)",
  rimSubtle: "rgba(255, 255, 255, 0.10)",
  inkPrimary: "#F4F5F7",
  inkSecondary: "#B3B9BE",
  inkMuted: "#8B9399",
  amber: "#FBC030",
  amberSoft: "rgba(251, 192, 48, 0.14)",
  amberBorder: "rgba(251, 192, 48, 0.36)",
  danger: "#FF9A8A",
  dangerSoft: "rgba(255, 154, 138, 0.12)",
  dangerBorder: "rgba(255, 154, 138, 0.38)",
  scrim: "rgba(0, 0, 0, 0.48)",
} as const;

export const FRIDAY_ISLAND_SPACE = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const FRIDAY_ISLAND_RADIUS = {
  chip: 10,
  card: 16,
  bubble: 20,
  composer: 26,
  pill: 999,
} as const;

const DOTO_ASSET = require("./Doto.ttf") as number;

export function useFridayDotoFont(): boolean {
  const [loaded] = useFonts({
    [FRIDAY_DOTO_FONT_FAMILY]: DOTO_ASSET,
  });
  return loaded;
}

export function dotoTextStyle(
  loaded: boolean,
  size: number,
  weight: TextStyle["fontWeight"] = "800",
): TextStyle {
  return {
    fontFamily: loaded
      ? FRIDAY_DOTO_FONT_FAMILY
      : Platform.OS === "ios"
        ? "ui-monospace"
        : "monospace",
    fontSize: size,
    fontWeight: weight,
  };
}
