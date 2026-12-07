import { View, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FridayFace, type FaceGaze } from "./FridayFace";
import type { FaceBrain, FaceInputs } from "./facePose";
import { FRIDAY_ISLAND_RADIUS, useFridayIslandColors } from "./fridayIslandTheme";

export type FridayEyePhase =
  | "idle"
  | "resting"
  | "listening"
  | "thinking"
  | "speaking"
  | "searching"
  | "acting"
  | "error";

const FACE: Record<FridayEyePhase, FaceInputs> = {
  idle: { phase: "idle", awake: true, startAwake: true },
  resting: { phase: "idle" },
  listening: { phase: "listening", startAwake: true },
  thinking: { phase: "thinking", startAwake: true },
  speaking: { phase: "speaking", startAwake: true },
  searching: { phase: "searching", startAwake: true },
  acting: { phase: "acting", startAwake: true },
  error: { phase: "error", startAwake: true },
};

export interface FridayEyeCapsuleProps {
  readonly width?: number;
  readonly height?: number;
  readonly phase?: FridayEyePhase;
  readonly glow?: boolean;
  readonly gaze?: FaceGaze;
  readonly brain?: FaceBrain;
  readonly paddingHorizontal?: number;
  readonly paddingVertical?: number;
  readonly style?: ViewStyle;
}

export function FridayEyeCapsule({
  width = 34,
  height = 22,
  phase = "idle",
  glow = false,
  gaze,
  brain,
  paddingHorizontal = 0,
  paddingVertical = 0,
  style,
}: FridayEyeCapsuleProps) {
  const colors = useFridayIslandColors();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const isError = phase === "error";
  const isActive = glow || phase === "speaking" || phase === "thinking";

  return (
    <View
      accessible={false}
      style={[
        {
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.eyeHousing,
          borderRadius: FRIDAY_ISLAND_RADIUS.pill,
          borderWidth: isActive ? 1.1 : 0.85,
          borderColor: isError ? colors.dangerBorder : colors.hairlineStrong,
          paddingHorizontal,
          paddingVertical,
          shadowColor: isError ? colors.danger : colors.accent,
          shadowOpacity: isActive ? (isDark ? 0.36 : 0.22) : 0,
          shadowRadius: isActive ? 8 : 0,
          shadowOffset: { width: 0, height: 0 },
        },
        style,
      ]}
    >
      <FridayFace
        width={width}
        height={height}
        face={FACE[phase]}
        tint={isError ? colors.danger : colors.eye}
        ink={colors.eyeInk}
        gaze={gaze}
        brain={brain}
      />
    </View>
  );
}
