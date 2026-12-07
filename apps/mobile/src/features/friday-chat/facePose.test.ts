import { describe, expect, it } from "vite-plus/test";

import {
  eyeDrawing,
  FaceBrain,
  faceDrawing,
  lidPath,
  type EyePose,
  type FaceInputs,
} from "./facePose";

const still = { x: 0, y: 0 };
const open: EyePose = { open: 1, look: still, shape: "open", pupil: 1 };

const awake: FaceInputs = { phase: "idle", awake: true, startAwake: true };

function settle(brain: FaceBrain, face: FaceInputs, seconds: number) {
  let pose = brain.pose(1, face, still, "calm");
  for (let t = 1; t <= 1 + seconds; t += 1 / 30) pose = brain.pose(t, face, still, "calm");
  return pose;
}

describe("FaceBrain", () => {
  it("shows crossed eyes on an error and never blinks them", () => {
    const pose = settle(new FaceBrain(() => 0), { phase: "error" }, 4);
    expect(pose.left.shape).toBe("cross");
    expect(pose.right.shape).toBe("cross");
  });

  it("looks up and to the side while thinking, with the eyes a little narrowed", () => {
    const brain = new FaceBrain(() => 1);
    const pose = settle(brain, { phase: "thinking" }, 1.2);
    expect(pose.left.look.x).toBeGreaterThan(0.3);
    expect(pose.left.look.y).toBeLessThan(-0.3);
    expect(pose.left.open).toBeLessThan(0.95);
  });

  it("blinks: the eyes close for a moment and open again", () => {
    const brain = new FaceBrain(() => 0);
    const opens: Array<number> = [];
    for (let t = 1; t < 4.6; t += 1 / 60) opens.push(brain.pose(t, awake, still, "calm").left.open);
    expect(Math.min(...opens)).toBeLessThan(0.16);
    expect(opens.at(-1)).toBeGreaterThan(0.9);
  });

  it("opens the eyes wider for a playful mood than for a sassy one", () => {
    const playful = new FaceBrain(() => 1);
    const sassy = new FaceBrain(() => 1);
    let wide = 0;
    let narrow = 0;
    for (let t = 1; t < 2; t += 1 / 30) {
      wide = playful.pose(t, awake, still, "playful").left.open;
      narrow = sassy.pose(t, awake, still, "sassy").left.open;
    }
    expect(wide).toBeGreaterThan(narrow + 0.2);
  });

  it("sleeps with closed eyes when idle and not awake, then plays one of its mood's tricks", () => {
    const brain = new FaceBrain(() => 0.2);
    const asleep: FaceInputs = { phase: "idle" };
    let closed = 1;
    const shapes = new Set<string>();
    for (let t = 1; t < 6; t += 1 / 30) {
      const pose = brain.pose(t, asleep, still, "happy");
      if (t < 3.9) closed = pose.left.open;
      shapes.add(pose.left.shape);
    }
    expect(closed).toBeLessThan(0.16);
    expect(shapes).toContain("heart");
  });

  it("gives every copy that shares a brain the same pose for the same moment", () => {
    const brain = new FaceBrain();
    brain.pose(1, awake, still, "calm");
    expect(brain.pose(2, awake, still, "calm")).toBe(brain.pose(2, awake, still, "calm"));
  });
});

describe("eye drawing", () => {
  const c = { x: 20, y: 20 };

  it("gives a happy mood a cheek lid on a fully open eye, and a calm mood none", () => {
    expect(lidPath(c, 8, 11, 1, "happy")).not.toBeNull();
    expect(lidPath(c, 8, 11, 1, "calm")).toBeNull();
    expect(lidPath(c, 8, 11, 0.6, "calm")).not.toBeNull();
  });

  it("draws each avatar's own eye: pupil, pixel block, glow halo, bead shine, sparkle shines", () => {
    const parts = (avatar: Parameters<typeof eyeDrawing>[4]) => {
      const eye = eyeDrawing(open, c, 8, 11, avatar, "calm");
      if (eye.kind !== "eye") throw new Error("expected an open eye");
      return eye;
    };
    expect(parts("classic").inside.map((part) => part.fill)).toEqual(["ink"]);
    // oxlint-disable-next-line t3code/no-sparkles-icon -- an eye avatar's name in the synced settings, not an icon
    expect(parts("sparkle").inside.map((part) => part.fill)).toEqual(["ink", "shine", "shineSoft"]);
    expect(parts("glow").halo).not.toBeNull();
    expect(parts("glow").inside).toEqual([]);
    expect(parts("beads").over.map((part) => part.fill)).toEqual(["shineDim"]);
    expect(parts("pixel").body).toBe("M 16 15 H 24 V 25 H 16 Z");
  });

  it("draws a closed eye as one line, square-ended for the pixel avatar", () => {
    const closed = { ...open, open: 0.05 };
    expect(eyeDrawing(closed, c, 8, 11, "classic", "calm")).toMatchObject({
      kind: "stroke",
      square: false,
    });
    expect(eyeDrawing(closed, c, 8, 11, "pixel", "calm")).toMatchObject({
      kind: "stroke",
      square: true,
    });
  });

  it("places the two eyes side by side around the middle of the face", () => {
    const pose = { left: open, right: open, offset: still, stretch: 1, snore: 0 };
    const { left, right } = faceDrawing(pose, 0, 34, 22, "pixel", "calm");
    if (left.kind !== "eye" || right.kind !== "eye") throw new Error("expected open eyes");
    const x = (body: string) => Number(body.split(" ")[1]);
    expect(x(left.body)).toBeLessThan(17);
    expect(x(right.body)).toBeGreaterThan(17);
  });

  it("draws vertical glow eyes as slender separated pills, not overlapping circles", () => {
    const pose = { left: open, right: open, offset: still, stretch: 1, snore: 0 };
    const { left, right } = faceDrawing(pose, 0, 96, 60, "glow", "calm");
    if (left.kind !== "eye" || right.kind !== "eye") throw new Error("expected open eyes");
    // Vertical segments V must exist and horizontal extents must stay well separated around x=48.
    expect(left.body).toContain(" V ");
    expect(right.body).toContain(" V ");
    const arcEndpointsX = (d: string) =>
      [...d.matchAll(/A [\d.]+ [\d.]+ 0 0 1 ([\d.]+) [\d.]+/g)].map((m) => Number(m[1]));
    const leftMaxX = Math.max(...arcEndpointsX(left.body));
    const rightMinX = Math.min(...arcEndpointsX(right.body));
    expect(rightMinX - leftMaxX).toBeGreaterThan(8);
  });
});
