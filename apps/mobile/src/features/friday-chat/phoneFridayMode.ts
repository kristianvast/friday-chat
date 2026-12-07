import { Platform } from "react-native";

export function isPhoneFridayMode(): boolean {
  return Platform.OS === "ios" && !Platform.isPad;
}
