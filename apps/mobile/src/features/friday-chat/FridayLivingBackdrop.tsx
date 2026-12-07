import { useMemo } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from "react-native-svg";

import { FRIDAY_ISLAND_COLORS } from "./fridayIslandTheme";

export function FridayLivingBackdrop(props: {
  readonly subtle?: boolean;
  readonly width?: number;
}) {
  const window = useWindowDimensions();
  const width = props.width ?? window.width;
  const height = window.height;
  const intensity = props.subtle ? 0.65 : 1;

  const dots = useMemo(() => {
    const step = 22;
    const cols = Math.ceil(width / step);
    const rows = Math.ceil(height / step);
    const halfW = Math.max(width * 0.5, 1);
    const centerY = height * 0.36;
    const denomY = Math.max(height * 0.55, 1);
    const result: Array<{ readonly x: number; readonly y: number; readonly opacity: number }> = [];

    for (let row = 0; row <= rows; row += 1) {
      const y = row * step + 8;
      const dy = (y - centerY) / denomY;
      const dyTerm = dy * dy * 0.65;
      for (let col = 0; col <= cols; col += 1) {
        const x = col * step + 8;
        const dx = (x - halfW) / halfW;
        const vignette = Math.max(0, 1 - (dx * dx * 0.55 + dyTerm));
        const wave = 0.5 + 0.5 * Math.sin(col * 0.38 + row * 0.26);
        const opacity = (0.032 + wave * 0.068 * vignette) * intensity;
        if (opacity > 0.025) {
          result.push({ x, y, opacity: Math.min(opacity, 0.22) });
        }
      }
    }
    return result;
  }, [width, height, intensity]);

  const minDim = Math.min(width, height);

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: FRIDAY_ISLAND_COLORS.background, overflow: "hidden" },
      ]}
    >
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id="orbTop" cx="50%" cy="26%" r="55%">
            <Stop
              offset="0%"
              stopColor={FRIDAY_ISLAND_COLORS.mint}
              stopOpacity={0.16 * intensity}
            />
            <Stop
              offset="55%"
              stopColor={FRIDAY_ISLAND_COLORS.mint}
              stopOpacity={0.04 * intensity}
            />
            <Stop offset="100%" stopColor={FRIDAY_ISLAND_COLORS.mint} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="orbBottomLeft" cx="22%" cy="72%" r="50%">
            <Stop
              offset="0%"
              stopColor={FRIDAY_ISLAND_COLORS.mintDeep}
              stopOpacity={0.13 * intensity}
            />
            <Stop offset="100%" stopColor={FRIDAY_ISLAND_COLORS.mintDeep} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="orbRight" cx="82%" cy="50%" r="42%">
            <Stop
              offset="0%"
              stopColor={FRIDAY_ISLAND_COLORS.mint}
              stopOpacity={0.08 * intensity}
            />
            <Stop offset="100%" stopColor={FRIDAY_ISLAND_COLORS.mint} stopOpacity={0} />
          </RadialGradient>
        </Defs>

        <Rect x={0} y={0} width={width} height={height} fill={FRIDAY_ISLAND_COLORS.background} />
        <Circle cx={width * 0.5} cy={height * 0.26} r={minDim * 0.85} fill="url(#orbTop)" />
        <Circle cx={width * 0.22} cy={height * 0.72} r={minDim * 0.72} fill="url(#orbBottomLeft)" />
        <Circle cx={width * 0.82} cy={height * 0.5} r={minDim * 0.58} fill="url(#orbRight)" />

        {dots.map((dot) => (
          <Rect
            key={`${dot.x}:${dot.y}`}
            x={dot.x - 0.8}
            y={dot.y - 0.8}
            width={1.6}
            height={1.6}
            rx={0.8}
            fill={FRIDAY_ISLAND_COLORS.mint}
            opacity={dot.opacity}
          />
        ))}
      </Svg>
    </View>
  );
}
