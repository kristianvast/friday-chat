import {
  agentEyes,
  agentEyesLookAt,
  type AgentEyesAction,
  type AgentEyesLook,
} from "@t3tools/shared/agentEyes";
import { useEffect, useRef, useState } from "react";

const SIZE = 16;
const FRAME_SECONDS = 1 / 30;
const CENTER: AgentEyesLook = { x: 0, y: 0 };

export function AgentEyes({ action, className }: { action: AgentEyesAction; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [time, setTime] = useState(0);
  const [cursor, setCursor] = useState(CENTER);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- steps the pose clock on animation frames while the eyes move, and stops on cleanup
  useEffect(() => {
    if (action === "resting" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = requestAnimationFrame(function tick(now) {
      const seconds = now / 1000;
      setTime((last) => (seconds - last >= FRAME_SECONDS ? seconds : last));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [action]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the pointer only while watching, and stops on cleanup
  useEffect(() => {
    if (action !== "watching") return;
    const follow = (event: PointerEvent) => {
      const box = ref.current?.getBoundingClientRect();
      if (!box) return;
      setCursor(
        agentEyesLookAt(
          event.clientX - box.left - box.width / 2,
          event.clientY - box.top - box.height / 2,
        ),
      );
    };
    addEventListener("pointermove", follow, { passive: true });
    return () => removeEventListener("pointermove", follow);
  }, [action]);

  return (
    <svg ref={ref} viewBox={`0 0 ${SIZE} ${SIZE}`} className={className} aria-hidden>
      {agentEyes(action, time, SIZE, cursor).map((eye) =>
        eye.kind === "open" ? (
          <path key={eye.side} d={eye.d} fill="currentColor" fillRule="evenodd" />
        ) : (
          <path
            key={eye.side}
            d={eye.d}
            fill="none"
            stroke="currentColor"
            strokeWidth={SIZE * 0.08}
            strokeLinecap="round"
          />
        ),
      )}
    </svg>
  );
}
