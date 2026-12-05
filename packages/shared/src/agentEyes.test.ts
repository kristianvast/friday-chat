import { describe, expect, it } from "vite-plus/test";
import { agentEyes, agentEyesAction, agentEyesLookAt } from "./agentEyes.ts";

describe("agentEyes", () => {
  it("maps row icons on web and mobile to the action the eyes act out", () => {
    expect(
      ["brain", "eye", "square-pen", "square.and.pencil", "terminal", "globe", "hammer"].map(
        agentEyesAction,
      ),
    ).toEqual(["thinking", "reading", "editing", "editing", "command", "searching", "working"]);
  });

  it("closes both eyes while resting", () => {
    expect(agentEyes("resting", 1, 16).map((eye) => eye.kind)).toEqual(["closed", "closed"]);
  });

  it("keeps the pupil inside the eye wherever the pointer is", () => {
    for (const [dx, dy] of [
      [500, 0],
      [-500, -500],
      [0, 900],
    ] as const) {
      for (const eye of agentEyes("watching", 1, 16, agentEyesLookAt(dx, dy))) {
        if (eye.kind !== "open") throw new Error("watching eyes should be open");
        expect(Math.abs(eye.px - eye.cx) + eye.pr).toBeLessThanOrEqual(eye.rx);
        expect(Math.abs(eye.py - eye.cy) + eye.pr).toBeLessThanOrEqual(eye.ry);
      }
    }
  });
});
