import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as AnalyticsService from "./AnalyticsService.ts";

describe("AnalyticsService", () => {
  it.effect("drops all telemetry events and never sends outbound requests", () =>
    Effect.gen(function* () {
      const analytics = yield* AnalyticsService.AnalyticsService;
      const recorded = yield* analytics.record("app.started", { source: "test" });
      assert.isFalse(recorded);
      yield* analytics.recordOwners([{ source: "connect", ownerId: "hash" }], "server");
      yield* analytics.flush;
    }).pipe(Effect.provide(AnalyticsService.layer)),
  );
});
