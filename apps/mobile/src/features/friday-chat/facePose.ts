// A port of FRIDAY's FaceBrain.swift and FridayFace.swift (the island head): the pose brain and the
// eye geometry, as pure functions that return SVG path data. Change them together.
import type { EyeAvatar, FaceMood } from "./facePreferencesModel";

export type FacePhase =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "searching"
  | "speaking"
  | "acting"
  | "error";

export interface FaceInputs {
  readonly phase: FacePhase;
  readonly awake?: boolean;
  readonly cheer?: boolean;
  readonly startAwake?: boolean;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type EyeShape = "open" | "happy" | "cross" | "heart";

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
  readonly snore: number;
}

type FaceTrick =
  | "peek"
  | "wink"
  | "lookAround"
  | "roll"
  | "dream"
  | "heart"
  | "yawn"
  | "snore"
  | "startle";

const TRICK_SECONDS: Record<FaceTrick, number> = {
  peek: 2,
  wink: 1.6,
  lookAround: 2.6,
  roll: 2.2,
  dream: 2.4,
  heart: 1.8,
  yawn: 2.4,
  snore: 4,
  startle: 1.4,
};

const MOODS: Record<
  FaceMood,
  {
    readonly boost: number;
    readonly cheek: number;
    readonly gap: readonly [number, number];
    readonly tricks: ReadonlyArray<FaceTrick>;
  }
> = {
  happy: {
    boost: 0.06,
    cheek: 0.22,
    gap: [8, 16],
    tricks: ["dream", "heart", "wink", "peek", "yawn", "snore"],
  },
  playful: {
    boost: 0.16,
    cheek: 0.12,
    gap: [4, 9],
    tricks: ["wink", "lookAround", "roll", "heart", "startle", "peek", "dream", "snore"],
  },
  calm: { boost: 0, cheek: 0, gap: [16, 30], tricks: ["peek", "yawn", "snore", "dream"] },
  sassy: {
    boost: -0.14,
    cheek: 0,
    gap: [9, 18],
    tricks: ["roll", "peek", "yawn", "lookAround", "snore"],
  },
};

const ZERO: Point = { x: 0, y: 0 };
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const mix = (a: Point, b: Point, f: number): Point => ({
  x: a.x + (b.x - a.x) * f,
  y: a.y + (b.y - a.y) * f,
});
const blink = (elapsed: number) =>
  elapsed >= 0 && elapsed < 0.16 ? 1 - Math.sin((elapsed / 0.16) * Math.PI) : 1;

function initialLook(phase: FacePhase, gaze: Point): Point {
  if (phase === "thinking") return { x: 0.62, y: -0.62 };
  if (phase === "searching") return { x: 0.55, y: -0.06 };
  return gaze;
}

export class FaceBrain {
  readonly #random: () => number;
  #last = 0;
  #look: Point = ZERO;
  #open = 0;
  #nextBlink = 0;
  #blinkStart = -10;
  #trick: FaceTrick | null = null;
  #trickStart = 0;
  #nextTrick = 0;
  #phase: FacePhase = "idle";
  #wasAsleep = true;
  #wakeStart = -10;
  #voice = 0;
  #initialized = false;
  #cached: FacePose | null = null;

  constructor(random: () => number = Math.random) {
    this.#random = random;
  }

  #between(range: readonly [number, number]): number {
    return range[0] + this.#random() * (range[1] - range[0]);
  }

  /** Steps the face to time `t`; a second call at the same `t` returns the same pose, so copies sharing one brain stay in step. */
  pose(t: number, inputs: FaceInputs, gaze: Point, mood: FaceMood): FacePose {
    if (this.#cached && t === this.#last) return this.#cached;
    if (!this.#initialized) {
      this.#initialized = true;
      if (inputs.startAwake) {
        this.#wasAsleep = false;
        this.#phase = inputs.phase;
        this.#open = inputs.phase === "searching" ? 0.78 : 1;
        this.#look = initialLook(inputs.phase, gaze);
      }
    }
    const dt = this.#last === 0 ? 1 / 60 : Math.min(Math.max(t - this.#last, 0.001), 0.1);
    this.#last = t;
    if (this.#nextBlink === 0) {
      this.#nextBlink = t + this.#between([2.8, 5.5]);
      this.#nextTrick = t + 3;
    }

    const { phase } = inputs;
    const cheer = inputs.cheer === true;
    const asleep = phase === "idle" && !inputs.awake && !cheer;
    if (phase !== this.#phase || asleep !== this.#wasAsleep) {
      if (this.#wasAsleep && !asleep) this.#wakeStart = t;
      this.#wasAsleep = asleep;
      this.#phase = phase;
      this.#trick = null;
      this.#nextTrick = t + 3;
    }

    const voiceTarget =
      phase === "speaking"
        ? Math.min(1, Math.max(0, 0.45 + 0.35 * Math.sin(t * 8.5) + 0.2 * Math.sin(t * 15.3)))
        : 0;
    this.#voice += (voiceTarget - this.#voice) * ease(voiceTarget > this.#voice ? 22 : 9.5, dt);
    const out = this.#voice;

    let target = ZERO;
    let targetOpen = 1;
    let rate = 10;
    let shape: EyeShape = "open";
    let pupil = 1;
    let offsetY = 0;
    let stretch = 1;
    let snore = 0;

    switch (phase) {
      case "idle":
        if (inputs.awake) {
          target = gaze;
          rate = 13;
        } else {
          targetOpen = 0;
          rate = 2;
          offsetY = Math.sin(t * 1.3) * 0.6;
        }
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
      case "searching":
        target = { x: Math.sin(t * 3.6) * 0.82, y: -0.05 + Math.cos(t * 1.9) * 0.06 };
        targetOpen = 0.78;
        pupil = 0.82;
        rate = 11;
        break;
      case "speaking":
        target = gaze;
        targetOpen = 1 - out * 0.32;
        offsetY = -out * 1.8;
        stretch = 1 + out * 0.1;
        break;
      case "acting":
        target = gaze;
        targetOpen = 0.84;
        pupil = 0.86;
        rate = 14;
        break;
      case "error":
        shape = "cross";
        break;
    }
    if (cheer) {
      shape = "happy";
      target = ZERO;
      offsetY = -Math.abs(Math.sin(t * 7)) * 1.6;
    }
    if (!asleep && shape === "open" && phase !== "searching") targetOpen += MOODS[mood].boost;

    const follow = ease(rate, dt);
    this.#look = mix(this.#look, target, follow);
    this.#open += (targetOpen - this.#open) * ease(asleep ? 2.5 : 9, dt);

    let openL = this.#open;
    let openR = this.#open;
    let lookL = this.#look;
    let lookR = this.#look;
    let shapeL: EyeShape = shape;
    let shapeR: EyeShape = shape;

    const wake = t - this.#wakeStart;
    if (wake >= 0 && wake < 0.55) {
      const swell = Math.sin((wake / 0.55) * Math.PI);
      openL *= 1 + 0.3 * swell;
      openR *= 1 + 0.3 * swell;
      pupil *= 1 - 0.25 * swell;
      offsetY -= swell * 1.4;
    }

    if (!asleep && shape === "open") {
      if (t >= this.#nextBlink) {
        this.#blinkStart = t;
        this.#nextBlink = t + this.#between([2.2, 5.5]);
      }
      const closing = blink(t - this.#blinkStart);
      openL *= closing;
      openR *= closing;
    }

    if (asleep) {
      if (this.#trick === null && t >= this.#nextTrick) {
        const { tricks } = MOODS[mood];
        this.#trick =
          tricks[Math.min(tricks.length - 1, Math.floor(this.#random() * tricks.length))]!;
        this.#trickStart = t;
      }
      const trick = this.#trick;
      if (trick !== null) {
        const p = (t - this.#trickStart) / TRICK_SECONDS[trick];
        if (p >= 1) {
          this.#trick = null;
          this.#nextTrick = t + this.#between(MOODS[mood].gap);
        } else {
          const env = Math.min(1, Math.sin(p * Math.PI) * 2.5);
          switch (trick) {
            case "peek":
              openR = Math.max(openR, 0.85 * env);
              lookR = mix(ZERO, gaze, env);
              break;
            case "wink":
              openL = Math.max(openL, 0.95 * env);
              lookL = mix(ZERO, gaze, env);
              if (env > 0.3) shapeR = "happy";
              break;
            case "lookAround":
              openL = Math.max(openL, 0.9 * env);
              openR = openL;
              lookL = mix(ZERO, { x: Math.sin(p * 2 * Math.PI) * 0.9, y: 0 }, env);
              lookR = lookL;
              break;
            case "roll": {
              openL = Math.max(openL, env);
              openR = openL;
              const angle = p * 2 * Math.PI - Math.PI / 2;
              lookL = mix(ZERO, { x: Math.cos(angle) * 0.85, y: Math.sin(angle) * 0.85 }, env);
              lookR = lookL;
              break;
            }
            case "dream":
              if (env > 0.2) {
                shapeL = "happy";
                shapeR = "happy";
              }
              offsetY -= Math.abs(Math.sin(p * 4 * Math.PI));
              break;
            case "heart":
              if (env > 0.2) {
                shapeL = "heart";
                shapeR = "heart";
              }
              stretch *= 1 + 0.08 * Math.sin(p * 6 * Math.PI);
              break;
            case "yawn":
              openL = Math.max(openL, 0.6 * env);
              openR = openL;
              stretch *= 1 + 0.35 * env;
              offsetY += env * 0.8;
              break;
            case "snore":
              offsetY -= Math.sin(p * Math.PI) * 1.6;
              snore = env;
              break;
            case "startle":
              openL = Math.max(openL, 1.3 * env);
              openR = openL;
              pupil *= 1 - 0.4 * env;
              offsetY -= env * 1.2;
              break;
          }
        }
      }
    }

    this.#cached = {
      left: { open: openL, look: lookL, shape: shapeL, pupil },
      right: { open: openR, look: lookR, shape: shapeR, pupil },
      offset: { x: 0, y: offsetY },
      stretch,
      snore,
    };
    return this.#cached;
  }

  static staticPose(inputs: FaceInputs, gaze: Point, mood: FaceMood): FacePose {
    let target = initialLook(inputs.phase, gaze);
    let targetOpen = 1;
    let shape: EyeShape = "open";
    let pupil = 1;
    let offsetY = 0;
    let stretch = 1;
    switch (inputs.phase) {
      case "idle":
        if (!inputs.awake && !inputs.cheer) targetOpen = 0;
        break;
      case "connecting":
        target = { x: 0.45, y: -0.15 };
        break;
      case "listening":
        break;
      case "thinking":
        target = { x: 0.62, y: -0.62 };
        targetOpen = 0.86;
        break;
      case "searching":
        target = { x: 0.55, y: -0.05 };
        targetOpen = 0.78;
        pupil = 0.82;
        break;
      case "speaking":
        targetOpen = 0.9;
        offsetY = -0.8;
        stretch = 1.05;
        break;
      case "acting":
        targetOpen = 0.84;
        pupil = 0.86;
        break;
      case "error":
        shape = "cross";
        break;
    }
    if (inputs.cheer) {
      shape = "happy";
      target = ZERO;
    }
    if (targetOpen > 0 && shape === "open" && inputs.phase !== "searching") {
      targetOpen += MOODS[mood].boost;
    }
    const eye: EyePose = { open: targetOpen, look: target, shape, pupil };
    return { left: eye, right: eye, offset: { x: 0, y: offsetY }, stretch, snore: 0 };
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
  const x0 = n(x);
  const x1 = n(x + r);
  const x2 = n(x + width - r);
  const x3 = n(x + width);
  const y0 = n(y);
  const y1 = n(y + r);
  const y2 = n(y + height - r);
  const y3 = n(y + height);
  const rn = n(r);
  return `M ${x1} ${y0} H ${x2} A ${rn} ${rn} 0 0 1 ${x3} ${y1} V ${y2} A ${rn} ${rn} 0 0 1 ${x2} ${y3} H ${x1} A ${rn} ${rn} 0 0 1 ${x0} ${y2} V ${y1} A ${rn} ${rn} 0 0 1 ${x1} ${y0} Z`;
};

const heartPath = (c: Point, s: number) => {
  const p = (dx: number, dy: number) => `${n(c.x + s * dx)} ${n(c.y + s * dy)}`;
  return [
    `M ${p(0, 0.45)}`,
    `C ${p(-0.15, 0.3)} ${p(-0.5, 0.15)} ${p(-0.5, -0.1)}`,
    `C ${p(-0.5, -0.45)} ${p(-0.05, -0.45)} ${p(0, -0.25)}`,
    `C ${p(0.05, -0.45)} ${p(0.5, -0.45)} ${p(0.5, -0.1)}`,
    `C ${p(0.5, 0.15)} ${p(0.15, 0.3)} ${p(0, 0.45)} Z`,
  ].join(" ");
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

export type EyeFill = "tint" | "ink" | "shine" | "shineSoft" | "shineDim";

export type EyeDrawing =
  | {
      readonly kind: "stroke";
      readonly d: string;
      readonly width: number;
      readonly square: boolean;
    }
  | { readonly kind: "heart"; readonly d: string }
  | {
      readonly kind: "eye";
      readonly lid: string | null;
      readonly body: string;
      readonly halo: { readonly d: string; readonly blur: number } | null;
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
  if (eye.shape === "heart") return { kind: "heart", d: heartPath(c, w * 1.2) };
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
    const body = pillPath(at.x - gw / 2, at.y - full / 2, gw, full);
    return {
      kind: "eye",
      lid: null,
      body,
      halo: { d: body, blur: w * 0.4 },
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
          fill: "shineDim",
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
    x: c.x + eye.look.x * Math.max(0, ew / 2 - r - w * 0.05),
    y: c.y + eye.look.y * Math.max(0, full / 2 - r - w * 0.05),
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

export interface SnoreLetter {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly opacity: number;
}

export interface FaceDrawing {
  readonly left: EyeDrawing;
  readonly right: EyeDrawing;
  readonly snore: ReadonlyArray<SnoreLetter>;
}

export function faceDrawing(
  pose: FacePose,
  t: number,
  width: number,
  height: number,
  avatar: EyeAvatar,
  mood: FaceMood,
): FaceDrawing {
  const w = Math.min(width * 0.28, height * 0.33);
  const h = w * 1.38;
  const gap = w * 0.42;
  // The island's offsets are points on a face about 9 pt wide per eye; scale them with the face.
  const k = w / 9;
  const driftX = (pose.left.look.x + pose.right.look.x) / 2;
  const driftY = (pose.left.look.y + pose.right.look.y) / 2;
  const drift = avatar === "glow" || avatar === "beads" ? 0.42 : 0.22;
  const cx = width / 2 + pose.offset.x * k + driftX * w * drift;
  const cy = height / 2 + pose.offset.y * k + driftY * w * drift * 0.75;
  const at = (side: -1 | 1): Point => ({ x: cx + (side * (gap + w)) / 2, y: cy });
  const snore =
    pose.snore > 0
      ? [0, 1].map((k2) => {
          const p = (((t * 0.4 + k2 * 0.5) % 1) + 1) % 1;
          return {
            id: k2,
            x: cx + gap / 2 + w * (0.7 + 0.5 * p),
            y: cy - h * (0.45 + 0.5 * p),
            size: w * (0.6 + 0.4 * p),
            opacity: Math.sin(p * Math.PI) * 0.8 * pose.snore,
          };
        })
      : [];
  return {
    left: eyeDrawing(pose.left, at(-1), w, h * pose.stretch, avatar, mood),
    right: eyeDrawing(pose.right, at(1), w, h * pose.stretch, avatar, mood),
    snore,
  };
}
