import { describe, expect, it } from "vite-plus/test";

import { findReservedKeywordRuns } from "./omoReservedKeywords.ts";

const painted = (text: string) =>
  findReservedKeywordRuns(text).map(({ start, end }) => text.slice(start, end));

describe("findReservedKeywordRuns", () => {
  it("finds every reserved keyword omo arms", () => {
    expect(painted("ulw fix the build")).toEqual(["ulw"]);
    expect(painted("ultrawork now")).toEqual(["ultrawork"]);
    expect(painted("mass ulw the repo")).toEqual(["mass ulw"]);
    expect(painted("ulw plan then ulw-loop")).toEqual(["ulw plan", "ulw-loop"]);
    expect(painted("ulw research caching")).toEqual(["ulw research"]);
  });

  it("skips places where omo does not arm the keyword", () => {
    expect(painted("see src/ulw/index.ts")).toEqual([]);
    expect(painted("rename my_ulw_var")).toEqual([]);
    expect(painted("run `ulw` later")).toEqual([]);
    expect(painted('the word "ulw" means')).toEqual([]);
    expect(painted("> ulw quoted")).toEqual([]);
    expect(painted("open https://x.dev/ulw")).toEqual([]);
    expect(painted("do not use ulw here")).toEqual([]);
    expect(painted("```\nulw\n```")).toEqual([]);
  });
});
