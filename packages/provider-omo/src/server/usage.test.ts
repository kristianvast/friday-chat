import { expect, it } from "vite-plus/test";

import { omoUsageReader } from "./usage.ts";

it("attributes native assistant usage to its own OmO session and accounts for cache tokens", () => {
  const { format } = omoUsageReader;
  const state = format.state.initial();
  const assistant = JSON.stringify({
    type: "message",
    id: "message-41",
    timestamp: "2026-11-30T12:00:00Z",
    message: {
      role: "assistant",
      provider: "anthropic",
      model: "fixture-model",
      usage: {
        input: 86,
        output: 29,
        cacheRead: 120,
        cacheWrite: 5,
        reasoning: 3,
        cost: { total: 0.18 },
      },
    },
  });
  expect(format.parseLine(assistant, state)).toEqual([]);
  expect(format.parseLine('{"type":"session","id":"fixture-session"}', state)).toEqual([]);
  expect(format.parseLine(assistant, state)).toEqual([
    {
      provider: "omo",
      model: "anthropic/fixture-model",
      sessionId: "fixture-session",
      dedupeKey: "message-41",
      timestampMs: 1796040000000,
      speed: "standard",
      reportedCostUsd: 0.18,
      totals: {
        uncachedInputTokens: 86,
        cachedInputTokens: 120,
        cacheCreationTokens: 5,
        outputTokens: 29,
        reasoningTokens: 3,
      },
    },
  ]);
});
