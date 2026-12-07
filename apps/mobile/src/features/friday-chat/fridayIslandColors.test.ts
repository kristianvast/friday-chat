import { describe, expect, it } from "vite-plus/test";

import { fridayIslandColors } from "./fridayIslandColors";

describe("fridayIslandColors", () => {
  it("takes the accent from the eye color, with the Mac's separate light and dark shades", () => {
    expect(fridayIslandColors("pink", "dark").accent).toBe("rgb(255, 140, 184)");
    expect(fridayIslandColors("pink", "light").accent).toBe("rgb(189, 36, 102)");
    expect(fridayIslandColors("white", "dark").accent).toBe("rgb(242, 245, 250)");
    expect(fridayIslandColors("white", "light").accent).toBe("rgb(31, 36, 41)");
  });

  it("puts dark text on a dark-mode accent and white text on a light-mode accent", () => {
    expect(fridayIslandColors("mint", "dark").onAccent).toBe("rgb(13, 15, 20)");
    expect(fridayIslandColors("mint", "light").onAccent).toBe("#FFFFFF");
  });

  it("tints the canvas toward the eye color and flips it for light mode", () => {
    const sky = fridayIslandColors("sky", "dark").background;
    const amber = fridayIslandColors("amber", "dark").background;
    expect(sky).not.toBe(amber);
    expect(fridayIslandColors("sky", "light").background).toBe("rgb(242, 245, 249)");
    expect(fridayIslandColors("sky", "light").inkPrimary).toBe("rgb(15, 18, 20)");
  });

  it("draws the eyes in the chosen color in both modes", () => {
    expect(fridayIslandColors("lavender", "dark").eye).toBe("rgb(189, 158, 255)");
    expect(fridayIslandColors("lavender", "light").eye).toBe("rgb(189, 158, 255)");
  });
});
