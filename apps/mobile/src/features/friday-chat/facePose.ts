// A port of FRIDAY's site/face.js (itself a port of FridayFace.swift): the pose brain and the eye
// geometry, as pure functions that return SVG path data. Change the three together.
import type { EyeAvatar, FaceMood } from "./facePreferencesModel";

export type FacePhase = "awake" | "connecting" | "listening" | "thinking" | "speaking" | "error";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type EyeShape = "open" | "happy" | "cross";

export interface EyePose {
  readonly open: number;
  readonly look: Point;
  readonly shape: EyeShape;
  readonly pupil: number;
}

export interface FacePose {
  readonly left: EyePose;
  readonly right: EyePose;
  readonly offset: Point;
  readonly stretch: number;
}

const MOODS: Record<FaceMood, { readonly boost: number; readonly cheek: number }> = {
  happy: { boost: 0.06, cheek: 0.22 },
  playful: { boost: 0.16, cheek: 0.12 },
  calm: { boost: 0, cheek: 0 },
  sassy: { boost: -0.14, cheek: 0 },
};

const ZERO: Point = { x: 0, y: 0 };
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export class FaceBrain {
  readonly #random: () => number;
  #last = 0;
  #look = { x: 0, y: 0 };
  #open = 1;
  #nextBlink = 0;
  #blinkStart = -10;
  #out = 0;

  constructor(random: () => number = Math.random) {
    this.#random = random;
  }

  pose(t: number, phase: FacePhase, gaze: Point, mood: FaceMood): FacePose {
    const dt = this.#last === 0 ? 1 / 60 : Math.min(Math.max(t - this.#last, 0.001), 0.1);
    this.#last = t;
    if (this.#nextBlink === 0) this.#nextBlink = t + 1.5;

    const outTarget =
      phase === "speaking"
        ? Math.max(0, 0.5 + 0.45 * Math.sin(t * 9.1) + 0.2 * Math.sin(t * 17.7))
        : 0;
    this.#out += (outTarget - this.#out) * ease(14, dt);

    let target = ZERO;
    let targetOpen = 1;
    let rate = 10;
    let shape: EyeShape = "open";
    let offsetY = 0;
    let stretch = 1;
    switch (phase) {
      case "awake":
        target = gaze;
        rate = 13;
        break;
      case "connecting":
        target = { x: Math.sin(t * 3.2) * 0.75, y: -0.15 };
        rate = 9;
        break;
      case "listening":
        target = gaze;
        rate = 12;
        break;
      case "thinking":
        target = { x: 0.62 + Math.cos(t * 1.8) * 0.18, y: -0.62 + Math.sin(t * 1.8) * 0.18 };
        targetOpen = 0.86;
        rate = 5;
        break;
      case "speaking":
        target = gaze;
        targetOpen = 1 - this.#out * 0.32;
        offsetY = -this.#out * 1.8;
        stretch = 1 + this.#out * 0.1;
        break;
      case "error":
        shape = "cross";
        break;
    }
    if (shape === "open") targetOpen += MOODS[mood].boost;

    const follow = ease(rate, dt);
    this.#look.x += (target.x - this.#look.x) * follow;
    this.#look.y += (target.y - this.#look.y) * follow;
    this.#open += (targetOpen - this.#open) * ease(9, dt);

    let open = this.#open;
    if (shape === "open") {
      if (t >= this.#nextBlink) {
        this.#blinkStart = t;
        this.#nextBlink = t + 2.2 + this.#random() * 3.3;
      }
      const sinceBlink = t - this.#blinkStart;
      if (sinceBlink >= 0 && sinceBlink < 0.16) {
        open *= 1 - Math.sin((sinceBlink / 0.16) * Math.PI);
      }
    }
    const eye: EyePose = { open, look: { ...this.#look }, shape, pupil: 1 };
    return { left: eye, right: eye, offset: { x: 0, y: offsetY }, stretch };
  }
}

export function wanderingGaze(t: number): Point {
  return { x: Math.sin(t * 0.7) * 0.6, y: Math.cos(t * 0.5) * 0.3 };
}

const n = (value: number) => Number(value.toFixed(2));

const ellipsePath = (cx: number, cy: number, rx: number, ry: number) =>
  `M ${n(cx - rx)} ${n(cy)} A ${n(rx)} ${n(ry)} 0 1 0 ${n(cx + rx)} ${n(cy)} A ${n(rx)} ${n(ry)} 0 1 0 ${n(cx - rx)} ${n(cy)} Z`;

const rectPath = (x: number, y: number, width: number, height: number) =>
  `M ${n(x)} ${n(y)} H ${n(x + width)} V ${n(y + height)} H ${n(x)} Z`;

const pillPath = (x: number, y: number, width: number, height: number) => {
  const r = Math.min(width, height) / 2;
  return `M ${n(x + r)} ${n(y)} H ${n(x + width - r)} A ${n(r)} ${n(r)} 0 0 1 ${n(x + width - r)} ${n(y + height)} H ${n(x + r)} A ${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)} Z`;
};

export function lidPath(
  c: Point,
  w: number,
  full: number,
  open: number,
  mood: FaceMood,
  step = 0,
): string | null {
  const { cheek } = MOODS[mood];
  if (!(open < 1 || cheek > 0)) return null;
  const cut = full * Math.max(1 - open, cheek);
  if (mood === "sassy") {
    const top = c.y - full / 2 + cut;
    return rectPath(c.x - w, step ? Math.round(top / step) * step : top, w * 2, full);
  }
  if (mood === "calm") {
    const top = c.y - full / 2 + cut;
    return `M ${n(c.x - w)} ${n(c.y + full)} L ${n(c.x - w)} ${n(top + cut * 0.6)} Q ${n(c.x)} ${n(top - cut * 0.9)} ${n(c.x + w)} ${n(top + cut * 0.6)} L ${n(c.x + w)} ${n(c.y + full)} Z`;
  }
  const bottom = c.y + full / 2 - cut;
  return `M ${n(c.x - w)} ${n(c.y - full)} L ${n(c.x + w)} ${n(c.y - full)} L ${n(c.x + w)} ${n(bottom + cut * 0.7)} Q ${n(c.x)} ${n(bottom - cut * 1.1)} ${n(c.x - w)} ${n(bottom + cut * 0.7)} Z`;
}

export type EyeFill = "tint" | "ink" | "shine" | "shineSoft" | "glow";

export type EyeDrawing =
  | {
      readonly kind: "stroke";
      readonly d: string;
      readonly width: number;
      readonly square: boolean;
    }
  | {
      readonly kind: "eye";
      readonly lid: string | null;
      readonly body: string;
      readonly halo: string | null;
      /** Drawn over the body and clipped to it: the pupil and its shines. */
      readonly inside: ReadonlyArray<{ readonly d: string; readonly fill: EyeFill }>;
      /** Drawn over the body, clipped only by the lid. */
      readonly over: ReadonlyArray<{ readonly d: string; readonly fill: EyeFill }>;
    };

export function eyeDrawing(
  eye: EyePose,
  c: Point,
  w: number,
  h: number,
  avatar: EyeAvatar,
  mood: FaceMood,
): EyeDrawing {
  const width = Math.max(1.4, w * 0.26);
  const square = avatar === "pixel";
  if (eye.shape === "cross") {
    const r = w * 0.42;
    return {
      kind: "stroke",
      d: `M ${n(c.x - r)} ${n(c.y - r)} L ${n(c.x + r)} ${n(c.y + r)} M ${n(c.x + r)} ${n(c.y - r)} L ${n(c.x - r)} ${n(c.y + r)}`,
      width,
      square,
    };
  }
  if (eye.shape === "happy") {
    return {
      kind: "stroke",
      d: `M ${n(c.x - w * 0.5)} ${n(c.y + h * 0.12)} Q ${n(c.x)} ${n(c.y - h * 0.42)} ${n(c.x + w * 0.5)} ${n(c.y + h * 0.12)}`,
      width,
      square,
    };
  }
  const open = Math.max(0, Math.min(1.4, eye.open));
  if (open < 0.16) {
    return {
      kind: "stroke",
      d: `M ${n(c.x - w * 0.5)} ${n(c.y)} Q ${n(c.x)} ${n(c.y + h * 0.22)} ${n(c.x + w * 0.5)} ${n(c.y)}`,
      width,
      square,
    };
  }
  if (avatar === "glow") {
    const gw = w * 0.92;
    const full = Math.max(gw * 0.45, h * open);
    const at = { x: c.x + eye.look.x * w * 0.12, y: c.y + eye.look.y * w * 0.1 };
    const spread = w * 0.32;
    return {
      kind: "eye",
      lid: null,
      body: pillPath(at.x - gw / 2, at.y - full / 2, gw, full),
      halo: pillPath(
        at.x - gw / 2 - spread,
        at.y - full / 2 - spread,
        gw + spread * 2,
        full + spread * 2,
      ),
      inside: [],
      over: [],
    };
  }
  if (avatar === "pixel") {
    const u = Math.max(1, Math.round(w / 4));
    const full = Math.round(u * 5 * Math.max(1, open));
    const x = Math.round(c.x - u * 2);
    const y = Math.round(c.y - full / 2);
    const px = x + u + Math.round(eye.look.x * u);
    const py = y + full / 2 - u + Math.round(eye.look.y * u * 1.5);
    const size = eye.pupil < 0.8 ? u : u * 2;
    return {
      kind: "eye",
      lid: lidPath(c, u * 4, full, open, mood, u),
      body: rectPath(x, y, u * 4, full),
      halo: null,
      inside: [
        {
          d: rectPath(px + (u * 2 - size) / 2, py + (u * 2 - size) / 2, size, size),
          fill: "ink",
        },
      ],
      over: [],
    };
  }
  if (avatar === "beads") {
    const d = w * 0.82;
    const at = { x: c.x + eye.look.x * w * 0.14, y: c.y + eye.look.y * w * 0.12 };
    const full = d * Math.max(1, open);
    const shine = d * 0.11;
    return {
      kind: "eye",
      lid: lidPath(at, d, full, open, mood),
      body: ellipsePath(at.x, at.y, d / 2, full / 2),
      halo: null,
      inside: [],
      over: [
        {
          d: ellipsePath(at.x - d * 0.28 + shine, at.y - full * 0.3 + shine, shine, shine),
          fill: "shineSoft",
        },
      ],
    };
  }
  // oxlint-disable-next-line t3code/no-sparkles-icon -- an eye avatar's name in the synced settings, not an icon
  const sparkle = avatar === "sparkle";
  const ew = w * (sparkle ? 1.2 : 1);
  const full = (sparkle ? w * 1.2 : h) * Math.max(1, open);
  const r = w * 0.3 * eye.pupil;
  const p = {
    x: c.x + eye.look.x * Math.max(0, ew / 2 - r - ew * 0.05),
    y: c.y + eye.look.y * Math.max(0, full / 2 - r - ew * 0.05),
  };
  const shine = w * 0.14;
  return {
    kind: "eye",
    lid: lidPath(c, ew, full, open, mood),
    body: ellipsePath(c.x, c.y, ew / 2, full / 2),
    halo: null,
    inside: [
      { d: ellipsePath(p.x, p.y, r, r), fill: "ink" },
      ...(sparkle
        ? [
            {
              d: ellipsePath(p.x - r * 0.95 + shine, p.y - r * 1.05 + shine, shine, shine),
              fill: "shine" as const,
            },
            {
              d: ellipsePath(
                p.x + r * 0.35 + shine / 2,
                p.y + r * 0.3 + shine / 2,
                shine / 2,
                shine / 2,
              ),
              fill: "shineSoft" as const,
            },
          ]
        : []),
    ],
    over: [],
  };
}

export function faceDrawing(
  pose: FacePose,
  width: number,
  height: number,
  avatar: EyeAvatar,
  mood: FaceMood,
): readonly [EyeDrawing, EyeDrawing] {
  const w = Math.min(width * 0.28, height * 0.33);
  const h = w * 1.38;
  const gap = w * 0.42;
  const k = w / 9;
  const driftX = (pose.left.look.x + pose.right.look.x) / 2;
  const driftY = (pose.left.look.y + pose.right.look.y) / 2;
  const drift = avatar === "glow" || avatar === "beads" ? 0.42 : 0.22;
  const cx = width / 2 + pose.offset.x * k + driftX * w * drift;
  const cy = height / 2 + pose.offset.y * k + driftY * w * drift * 0.75;
  const at = (side: -1 | 1): Point => ({ x: cx + (side * (gap + w)) / 2, y: cy });
  return [
    eyeDrawing(pose.left, at(-1), w, h * pose.stretch, avatar, mood),
    eyeDrawing(pose.right, at(1), w, h * pose.stretch, avatar, mood),
  ];
}
