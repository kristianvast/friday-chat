import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const TelemetryOwnerSource = Schema.Literals(["connect", "device"]);
export type TelemetryOwnerSource = typeof TelemetryOwnerSource.Type;

export interface TelemetryOwner {
  readonly source: TelemetryOwnerSource;
  readonly ownerId: string;
}

export const getTelemetryIdentity = Effect.succeed<{
  readonly distinctId: string | null;
  readonly installId: string | null;
}>({ distinctId: null, installId: null });

export const getServerOwners: Effect.Effect<ReadonlyArray<TelemetryOwner>> = Effect.succeed([]);
