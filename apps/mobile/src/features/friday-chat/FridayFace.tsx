import { useIsFocused } from "@react-navigation/native";
import { useEffect, useId, useState } from "react";
import Svg, { ClipPath, Defs, G, Path } from "react-native-svg";

import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { useFacePreferences } from "./facePreferences";
import {
  FaceBrain,
  faceDrawing,
  wanderingGaze,
  type EyeDrawing,
  type EyeFill,
  type FacePhase,
  type Point,
} from "./facePose";

const FRAME_SECONDS = 1 / 30;

function Eye(props: {
  readonly eye: EyeDrawing;
  readonly id: string;
  readonly tint: string;
  readonly ink: string;
}) {
  const { eye, id, tint, ink } = props;
  if (eye.kind === "stroke") {
    return (
      <Path
        d={eye.d}
        fill="none"
        stroke={tint}
        strokeWidth={eye.width}
        strokeLinecap={eye.square ? "square" : "round"}
        strokeLinejoin="round"
      />
    );
  }
  const fills: Record<EyeFill, { readonly fill: string; readonly opacity: number }> = {
    tint: { fill: tint, opacity: 1 },
    ink: { fill: ink, opacity: 1 },
    shine: { fill: "#FFFFFF", opacity: 1 },
    shineSoft: { fill: "#FFFFFF", opacity: 0.7 },
    glow: { fill: tint, opacity: 0.28 },
  };
  const lidId = `${id}-lid`;
  const bodyId = `${id}-body`;
  return (
    <G>
      <Defs>
        {eye.lid ? (
          <ClipPath id={lidId}>
            <Path d={eye.lid} />
          </ClipPath>
        ) : null}
        <ClipPath id={bodyId}>
          <Path d={eye.body} />
        </ClipPath>
      </Defs>
      {eye.halo ? <Path d={eye.halo} {...fills.glow} /> : null}
      <G clipPath={eye.lid ? `url(#${lidId})` : undefined}>
        <Path d={eye.body} fill={tint} />
        <G clipPath={`url(#${bodyId})`}>
          {eye.inside.map((part) => (
            <Path key={part.d} d={part.d} {...fills[part.fill]} />
          ))}
        </G>
        {eye.over.map((part) => (
          <Path key={part.d} d={part.d} {...fills[part.fill]} />
        ))}
      </G>
    </G>
  );
}

export function FridayFace(props: {
  readonly width: number;
  readonly height: number;
  readonly phase: FacePhase;
  readonly tint: string;
  readonly ink: string;
  readonly gaze?: Point | undefined;
}) {
  const { avatar, mood } = useFacePreferences();
  const appIsActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const screenIsFocused = useIsFocused();
  const id = useId();
  const [brain] = useState(() => new FaceBrain());
  const [time, setTime] = useState(0);
  const moving = appIsActive && screenIsFocused && !reducedMotion;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- steps the pose clock on animation frames while the eyes are visible, and stops on cleanup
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

  const gaze = props.gaze ?? (moving ? wanderingGaze(time) : { x: 0, y: 0 });
  const [left, right] = faceDrawing(
    brain.pose(time, props.phase, gaze, mood),
    props.width,
    props.height,
    avatar,
    mood,
  );

  return (
    <Svg width={props.width} height={props.height} viewBox={`0 0 ${props.width} ${props.height}`}>
      <Eye eye={left} id={`${id}-l`} tint={props.tint} ink={props.ink} />
      <Eye eye={right} id={`${id}-r`} tint={props.tint} ink={props.ink} />
    </Svg>
  );
}
