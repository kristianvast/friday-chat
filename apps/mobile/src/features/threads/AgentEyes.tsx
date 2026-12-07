import { useIsFocused } from "@react-navigation/native";
import { agentEyes, type AgentEyesAction, type AgentEyesLook } from "@t3tools/shared/agentEyes";
import { useEffect, useState } from "react";
import Svg, { Path } from "react-native-svg";

import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { useUniwindTheme } from "../../lib/useUniwindTheme";

const SIZE = 16;
const FRAME_SECONDS = 1 / 30;

export function AgentEyes(props: {
  readonly action: AgentEyesAction;
  readonly look?: AgentEyesLook;
}) {
  const color = useUniwindTheme()["--color-icon-subtle"];
  const appIsActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const screenIsFocused = useIsFocused();
  const [time, setTime] = useState(0);
  const moving = props.action !== "resting" && appIsActive && screenIsFocused && !reducedMotion;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- steps the pose clock on animation frames while the eyes move and are visible, and stops on cleanup
  useEffect(() => {
    if (!moving) return;
    let frame = 0;
    const tick = (now: number) => {
      const seconds = now / 1000;
      setTime((last) => (seconds - last >= FRAME_SECONDS ? seconds : last));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [moving]);

  return (
    <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
      {agentEyes(props.action, time, SIZE, props.look).map((eye) =>
        eye.kind === "open" ? (
          <Path key={eye.side} d={eye.d} fill={color} fillRule="evenodd" />
        ) : (
          <Path
            key={eye.side}
            d={eye.d}
            fill="none"
            stroke={color}
            strokeWidth={SIZE * 0.08}
            strokeLinecap="round"
          />
        ),
      )}
    </Svg>
  );
}
