import { describe, expect, it } from "vite-plus/test";

import { BACKGROUND_RESET_THRESHOLD_MS, shouldStartNewChatOnReturn } from "./backgroundReset";

describe("shouldStartNewChatOnReturn", () => {
  it("returns true when away for 60 seconds or more with messages, idle, and empty draft", () => {
    expect(
      shouldStartNewChatOnReturn({
        backgroundedAtMs: 1_000,
        returnedAtMs: 1_000 + BACKGROUND_RESET_THRESHOLD_MS,
        replying: false,
        draft: "",
        hasMessages: true,
      }),
    ).toBe(true);

    expect(
      shouldStartNewChatOnReturn({
        backgroundedAtMs: 1_000,
        returnedAtMs: 1_000 + 120_000,
        replying: false,
        draft: "   \n ",
        hasMessages: true,
      }),
    ).toBe(true);
  });

  it("returns false when away for less than 60 seconds", () => {
    expect(
      shouldStartNewChatOnReturn({
        backgroundedAtMs: 1_000,
        returnedAtMs: 1_000 + BACKGROUND_RESET_THRESHOLD_MS - 1,
        replying: false,
        draft: "",
        hasMessages: true,
      }),
    ).toBe(false);
  });

  it("returns false when a reply is streaming", () => {
    expect(
      shouldStartNewChatOnReturn({
        backgroundedAtMs: 1_000,
        returnedAtMs: 1_000 + 90_000,
        replying: true,
        draft: "",
        hasMessages: true,
      }),
    ).toBe(false);
  });

  it("returns false when the composer holds a non-empty draft", () => {
    expect(
      shouldStartNewChatOnReturn({
        backgroundedAtMs: 1_000,
        returnedAtMs: 1_000 + 90_000,
        replying: false,
        draft: "Follow up on the build",
        hasMessages: true,
      }),
    ).toBe(false);
  });

  it("returns false when there are no messages or no background timestamp", () => {
    expect(
      shouldStartNewChatOnReturn({
        backgroundedAtMs: null,
        returnedAtMs: 120_000,
        replying: false,
        draft: "",
        hasMessages: true,
      }),
    ).toBe(false);

    expect(
      shouldStartNewChatOnReturn({
        backgroundedAtMs: 1_000,
        returnedAtMs: 120_000,
        replying: false,
        draft: "",
        hasMessages: false,
      }),
    ).toBe(false);
  });
});
