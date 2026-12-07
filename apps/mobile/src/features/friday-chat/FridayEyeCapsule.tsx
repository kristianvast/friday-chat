import { View, type ViewStyle } from "react-native";
import Svg, { Ellipse, G, Path, Rect } from "react-native-svg";

import { FRIDAY_ISLAND_COLORS, FRIDAY_ISLAND_RADIUS } from "./fridayIslandTheme";

export type FridayEyePhase = "idle" | "thinking" | "speaking" | "searching" | "error";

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
  lookX = 0,
  lookY = 0,
  paddingHorizontal = 0,
  paddingVertical = 0,
  style,
}: FridayEyeCapsuleProps) {
  const isError = phase === "error";
  const isSearching = phase === "searching";
  const isActive = glow || phase === "speaking" || phase === "thinking";
  const eyeTint = isError ? FRIDAY_ISLAND_COLORS.danger : FRIDAY_ISLAND_COLORS.eyeWhite;
  const rimColor = isError
    ? FRIDAY_ISLAND_COLORS.dangerBorder
    : isActive
      ? FRIDAY_ISLAND_COLORS.hairlineStrong
      : FRIDAY_ISLAND_COLORS.hairlineStrong;

  const eyeW = Math.min(width * 0.28, height * 0.36);
  const eyeH = eyeW * 1.38;
  const gap = eyeW * 0.42;
  const cx = width / 2 + lookX * eyeW * 0.22;
  const cy = height / 2 + lookY * eyeW * 0.16;
  const leftX = cx - (gap + eyeW) / 2;
  const rightX = cx + (gap + eyeW) / 2;
  const pupilR = eyeW * 0.3;
  const maxPupilX = Math.max(0, eyeW / 2 - pupilR - eyeW * 0.05);
  const maxPupilY = Math.max(0, eyeH / 2 - pupilR - eyeW * 0.05);
  const pupilDx = lookX * maxPupilX;
  const pupilDy = lookY * maxPupilY;
  const crossR = eyeW * 0.42;
  const strokeWidth = Math.max(1.5, eyeW * 0.26);

  return (
    <View
      accessible={false}
      style={[
        {
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: FRIDAY_ISLAND_COLORS.eyeHousing,
          borderRadius: FRIDAY_ISLAND_RADIUS.pill,
          borderWidth: isActive ? 1.1 : 0.9,
          borderColor: rimColor,
          paddingHorizontal,
          paddingVertical,
          shadowColor: isError ? FRIDAY_ISLAND_COLORS.danger : FRIDAY_ISLAND_COLORS.mint,
          shadowOpacity: isActive ? 0.34 : 0.12,
          shadowRadius: isActive ? 10 : 4,
          shadowOffset: { width: 0, height: 0 },
        },
        style,
      ]}
    >
      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {[leftX, rightX].map((ex) =>
          isError ? (
            <Path
              key={ex}
              d={`M ${ex - crossR} ${cy - crossR} L ${ex + crossR} ${cy + crossR} M ${ex + crossR} ${cy - crossR} L ${ex - crossR} ${cy + crossR}`}
              stroke={eyeTint}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
            />
          ) : (
            <G key={ex}>
              <Ellipse cx={ex} cy={cy} rx={eyeW / 2} ry={eyeH / 2} fill={eyeTint} />
              <Ellipse
                cx={ex + pupilDx}
                cy={cy + pupilDy}
                rx={pupilR}
                ry={pupilR}
                fill={FRIDAY_ISLAND_COLORS.eyeInk}
              />
              {isSearching ? (
                <Rect
                  x={ex - eyeW / 2 - 1}
                  y={cy - eyeH / 2 - 1}
                  width={eyeW + 2}
                  height={eyeH * 0.34}
                  fill={FRIDAY_ISLAND_COLORS.eyeHousing}
                />
              ) : null}
            </G>
          ),
        )}
      </Svg>
    </View>
  );
}
