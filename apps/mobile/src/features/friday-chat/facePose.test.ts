import { describe, expect, it } from "vite-plus/test";

import { eyeDrawing, FaceBrain, faceDrawing, lidPath, type EyePose } from "./facePose";

const still = { x: 0, y: 0 };
const open: EyePose = { open: 1, look: still, shape: "open", pupil: 1 };

function settle(brain: FaceBrain, phase: Parameters<FaceBrain["pose"]>[1], seconds: number) {
  let pose = brain.pose(1, phase, still, "calm");
  for (let t = 1; t <= 1 + seconds; t += 1 / 30) pose = brain.pose(t, phase, still, "calm");
  return pose;
}

describe("FaceBrain", () => {
  it("shows crossed eyes on an error and never blinks them", () => {
    const pose = settle(new FaceBrain(() => 0), "error", 4);
    expect(pose.left.shape).toBe("cross");
    expect(pose.right.shape).toBe("cross");
  });

  it("looks up and to the side while thinking, with the eyes a little narrowed", () => {
    const brain = new FaceBrain(() => 1);
    const pose = settle(brain, "thinking", 1.2);
    expect(pose.left.look.x).toBeGreaterThan(0.3);
    expect(pose.left.look.y).toBeLessThan(-0.3);
    expect(pose.left.open).toBeLessThan(0.95);
  });

  it("blinks: the eyes close for a moment and open again", () => {
    const brain = new FaceBrain(() => 0);
    const opens: Array<number> = [];
    for (let t = 1; t < 3.2; t += 1 / 60)
      opens.push(brain.pose(t, "awake", still, "calm").left.open);
    expect(Math.min(...opens)).toBeLessThan(0.16);
    expect(opens.at(-1)).toBeGreaterThan(0.9);
  });

  it("opens the eyes wider for a playful mood than for a sassy one", () => {
    const playful = new FaceBrain(() => 1);
    const sassy = new FaceBrain(() => 1);
    let wide = 0;
    let narrow = 0;
    for (let t = 1; t < 2; t += 1 / 30) {
      wide = playful.pose(t, "awake", still, "playful").left.open;
      narrow = sassy.pose(t, "awake", still, "sassy").left.open;
    }
    expect(wide).toBeGreaterThan(narrow + 0.2);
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
    expect(parts("beads").over.map((part) => part.fill)).toEqual(["shineSoft"]);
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
    const pose = { left: open, right: open, offset: still, stretch: 1 };
    const [left, right] = faceDrawing(pose, 34, 22, "pixel", "calm");
    if (left.kind !== "eye" || right.kind !== "eye") throw new Error("expected open eyes");
    const x = (body: string) => Number(body.split(" ")[1]);
    expect(x(left.body)).toBeLessThan(17);
    expect(x(right.body)).toBeGreaterThan(17);
  });
});
