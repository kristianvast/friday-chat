// Friday's classic eyes (FRIDAY site/face.js), posed per agent action as a pure function of
// time, so every copy of a row (the shimmer overlay too) blinks and looks in step.

export type AgentEyesAction =
  | "thinking"
  | "reading"
  | "editing"
  | "command"
  | "searching"
  | "working"
  | "watching"
  | "resting";

export interface AgentEyesLook {
  readonly x: number;
  readonly y: number;
}

export type AgentEye =
  | {
      readonly side: "left" | "right";
      readonly kind: "open";
      readonly d: string;
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
      readonly px: number;
      readonly py: number;
      readonly pr: number;
    }
  | { readonly side: "left" | "right"; readonly kind: "closed"; readonly d: string };

const ellipsePath = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`;

const CENTER: AgentEyesLook = { x: 0, y: 0 };
const DARTS: ReadonlyArray<AgentEyesLook> = [
  { x: -0.7, y: -0.3 },
  { x: 0.6, y: 0.2 },
  { x: -0.2, y: 0.5 },
  { x: 0.8, y: -0.4 },
  { x: 0, y: 0 },
  { x: -0.6, y: 0.4 },
];

const frac = (v: number) => v - Math.floor(v);

export function agentEyesGaze(action: AgentEyesAction, t: number, cursor: AgentEyesLook = CENTER) {
  switch (action) {
    case "thinking":
      return {
        look: { x: 0.62 + Math.cos(t * 1.8) * 0.18, y: -0.62 + Math.sin(t * 1.8) * 0.18 },
        open: 0.86,
        pupil: 1,
      };
    case "reading":
      return {
        look: { x: -0.75 + 1.5 * frac(t * 0.45), y: -0.3 + 0.3 * (Math.floor(t * 0.45) % 3) },
        open: 0.9,
        pupil: 1,
      };
    case "editing":
      return { look: { x: Math.sin(t * 5) * 0.2, y: 0.45 }, open: 0.62, pupil: 0.86 };
    case "command":
      return { look: { x: 0.15 + Math.sin(t * 0.9) * 0.1, y: 0.25 }, open: 0.84, pupil: 0.86 };
    case "searching":
      return { look: DARTS[Math.floor(t / 0.45) % DARTS.length]!, open: 1.05, pupil: 1 };
    case "watching":
      return { look: cursor, open: 1, pupil: 1 };
    case "working":
      return {
        look: { x: Math.sin(t * 1.6) * 0.5, y: Math.cos(t * 1.1) * 0.15 },
        open: 0.95,
        pupil: 1,
      };
    case "resting":
      return { look: CENTER, open: 0, pupil: 1 };
  }
}

export function agentEyesAction(icon: string): AgentEyesAction {
  switch (icon) {
    case "brain":
      return "thinking";
    case "eye":
      return "reading";
    case "square-pen":
    case "square.and.pencil":
      return "editing";
    case "terminal":
      return "command";
    case "search":
    case "globe":
    case "magnifyingglass":
      return "searching";
    default:
      return "working";
  }
}

export function agentEyes(
  action: AgentEyesAction,
  t: number,
  size: number,
  cursor: AgentEyesLook = CENTER,
): readonly [AgentEye, AgentEye] {
  const { look, open: wide, pupil } = agentEyesGaze(action, t, cursor);
  const sinceBlink = frac(t / 3.9) * 3.9;
  const blink = sinceBlink < 0.16 ? 1 - Math.sin((sinceBlink / 0.16) * Math.PI) : 1;
  const open = wide * blink;
  const w = size * 0.36;
  const h = w * 1.38;
  const gap = w * 0.42;
  const cx = size / 2 + look.x * w * 0.22;
  const cy = size / 2 + look.y * w * 0.16;
  const eye = (side: "left" | "right"): AgentEye => {
    const x = cx + ((side === "left" ? -1 : 1) * (gap + w)) / 2;
    if (open < 0.16) {
      return {
        side,
        kind: "closed",
        d: `M${x - w / 2} ${cy}Q${x} ${cy + h * 0.22} ${x + w / 2} ${cy}`,
      };
    }
    const rx = w / 2;
    const ry = (h / 2) * Math.min(open, 1.3);
    const pr = w * 0.3 * pupil;
    const px = x + look.x * Math.max(0, rx - pr - w * 0.05);
    const py = cy + look.y * Math.max(0, ry - pr - w * 0.05);
    return {
      side,
      kind: "open",
      d: ellipsePath(x, cy, rx, ry) + ellipsePath(px, py, pr, pr),
      cx: x,
      cy,
      rx,
      ry,
      px,
      py,
      pr,
    };
  };
  return [eye("left"), eye("right")];
}

export function agentEyesLookAt(dx: number, dy: number): AgentEyesLook {
  const dist = Math.max(1, Math.hypot(dx, dy));
  const reach = Math.min(1, dist / 180);
  return { x: (dx / dist) * reach, y: (dy / dist) * reach };
}
