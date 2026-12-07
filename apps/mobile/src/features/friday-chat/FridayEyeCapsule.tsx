import { View, type ViewStyle } from "react-native";

import { FridayFace } from "./FridayFace";
import type { FacePhase } from "./facePose";
import { FRIDAY_ISLAND_RADIUS, useFridayIslandColors } from "./fridayIslandTheme";

export type FridayEyePhase = "idle" | "thinking" | "speaking" | "searching" | "error";

const FACE_PHASE: Record<FridayEyePhase, FacePhase> = {
  idle: "awake",
  thinking: "thinking",
  speaking: "speaking",
  searching: "connecting",
  error: "error",
};

export interface FridayEyeCapsuleProps {
  readonly width?: number;
  readonly height?: number;
  readonly phase?: FridayEyePhase;
  readonly glow?: boolean;
  readonly lookX?: number;
  readonly lookY?: number;
  readonly paddingHorizontal?: number;
  readonly paddingVertical?: number;
  readonly style?: ViewStyle;
}

export function FridayEyeCapsule({
  width = 34,
  height = 22,
  phase = "idle",
  glow = false,
  lookX,
  lookY,
  paddingHorizontal = 0,
  paddingVertical = 0,
  style,
}: FridayEyeCapsuleProps) {
  const colors = useFridayIslandColors();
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
          borderWidth: isActive ? 1.1 : 0.9,
          borderColor: isError ? colors.dangerBorder : colors.hairlineStrong,
          paddingHorizontal,
          paddingVertical,
          shadowColor: isError ? colors.danger : colors.accent,
          shadowOpacity: isActive ? 0.34 : 0.12,
          shadowRadius: isActive ? 10 : 4,
          shadowOffset: { width: 0, height: 0 },
        },
        style,
      ]}
    >
      <FridayFace
        width={width}
        height={height}
        phase={FACE_PHASE[phase]}
        tint={isError ? colors.danger : colors.eye}
        ink={colors.eyeInk}
        gaze={
          lookX === undefined && lookY === undefined ? undefined : { x: lookX ?? 0, y: lookY ?? 0 }
        }
      />
    </View>
  );
}
