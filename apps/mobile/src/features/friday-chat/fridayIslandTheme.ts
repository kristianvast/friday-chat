import { useFonts } from "expo-font";
import { Platform, type TextStyle } from "react-native";

import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useFacePreferences } from "./facePreferences";
import { fridayIslandColors, type FridayIslandColors } from "./fridayIslandColors";

export const FRIDAY_DOTO_FONT_FAMILY = "Doto";

export function useFridayIslandColors(): FridayIslandColors {
  const { color } = useFacePreferences();
  const { themeAppearance } = useAppearancePreferences();
  return fridayIslandColors(color, themeAppearance);
}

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
