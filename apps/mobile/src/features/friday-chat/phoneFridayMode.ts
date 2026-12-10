import { Dimensions, Platform } from "react-native";

// Android tablets start at 600dp smallest width, the same cutoff withAndroidTabletOrientation uses.
export function isPhoneFridayMode(): boolean {
  if (Platform.OS === "ios") return !Platform.isPad;
  if (Platform.OS !== "android") return false;
  const { width, height } = Dimensions.get("screen");
  return Math.min(width, height) < 600;
}
