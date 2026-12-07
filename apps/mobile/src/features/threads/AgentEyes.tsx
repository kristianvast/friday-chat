import { agentEyesGaze, type AgentEyesAction, type AgentEyesLook } from "@t3tools/shared/agentEyes";

import { FridayEyeCapsule, type FridayEyePhase } from "../friday-chat/FridayEyeCapsule";
import type { FaceBrain } from "../friday-chat/facePose";

const PHASE: Record<AgentEyesAction, FridayEyePhase> = {
  thinking: "thinking",
  searching: "searching",
  reading: "acting",
  editing: "acting",
  command: "acting",
  working: "acting",
  watching: "listening",
  resting: "resting",
};

export function AgentEyes(props: {
  readonly action: AgentEyesAction;
  readonly look?: AgentEyesLook;
  readonly brain?: FaceBrain;
}) {
  const { action, look } = props;
  return (
    <FridayEyeCapsule
      width={24}
      height={16}
      phase={PHASE[action]}
      gaze={(t) => agentEyesGaze(action, t, look).look}
      brain={props.brain}
    />
  );
}
