import { useIsFocused } from "@react-navigation/native";
import { useEffect, useId, useState } from "react";
import Svg, {
  ClipPath,
  Defs,
  FeGaussianBlur,
  Filter,
  G,
  Path,
  Text as SvgText,
} from "react-native-svg";

import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { useFacePreferences } from "./facePreferences";
import {
  FaceBrain,
  faceDrawing,
  wanderingGaze,
  type EyeDrawing,
  type EyeFill,
  type FaceInputs,
  type Point,
} from "./facePose";

const FRAME_SECONDS = 1 / 30;
const HEART = "rgb(255, 92, 128)";

export type FaceGaze = Point | ((t: number) => Point);

function Eye(props: {
  readonly eye: EyeDrawing;
  readonly id: string;
  readonly tint: string;
  readonly ink: string;
}) {
  const { eye, id, tint, ink } = props;
  if (eye.kind === "heart") return <Path d={eye.d} fill={HEART} />;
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
    shineSoft: { fill: "#FFFFFF", opacity: 0.85 },
    shineDim: { fill: "#FFFFFF", opacity: 0.6 },
  };
  const lidId = `${id}-lid`;
  const bodyId = `${id}-body`;
  const haloId = `${id}-halo`;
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
        {eye.halo ? (
          <Filter id={haloId} x="-150%" y="-150%" width="400%" height="400%">
            <FeGaussianBlur stdDeviation={eye.halo.blur} />
          </Filter>
        ) : null}
      </Defs>
      {eye.halo ? (
        <Path d={eye.halo.d} fill={tint} opacity={0.8} filter={`url(#${haloId})`} />
      ) : null}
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
  readonly face: FaceInputs;
  readonly tint: string;
  readonly ink: string;
  readonly gaze?: FaceGaze | undefined;
  readonly brain?: FaceBrain | undefined;
}) {
  const { avatar, mood } = useFacePreferences();
  const appIsActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const screenIsFocused = useIsFocused();
  const id = useId();
  const [ownBrain] = useState(() => new FaceBrain());
  const brain = props.brain ?? ownBrain;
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

  const gaze =
    typeof props.gaze === "function"
      ? props.gaze(time)
      : (props.gaze ?? (moving ? wanderingGaze(time) : { x: 0, y: 0 }));
  const pose =
    moving && time > 0
      ? brain.pose(time, props.face, gaze, mood)
      : FaceBrain.staticPose(props.face, gaze, mood);
  const drawing = faceDrawing(pose, time, props.width, props.height, avatar, mood);

  return (
    <Svg width={props.width} height={props.height} viewBox={`0 0 ${props.width} ${props.height}`}>
      <Eye eye={drawing.left} id={`${id}-l`} tint={props.tint} ink={props.ink} />
      <Eye eye={drawing.right} id={`${id}-r`} tint={props.tint} ink={props.ink} />
      {drawing.snore.map((z) => (
        <SvgText
          key={z.id}
          x={z.x}
          y={z.y}
          fontSize={z.size}
          fontWeight="900"
          fill={props.tint}
          opacity={z.opacity}
          textAnchor="middle"
          alignmentBaseline="central"
        >
          z
        </SvgText>
      ))}
    </Svg>
  );
}
