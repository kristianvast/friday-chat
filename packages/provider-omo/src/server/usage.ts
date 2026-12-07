// @effect-diagnostics nodeBuiltinImport:off
import * as NodeOS from "node:os";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import {
  parseTimestampMs,
  tokenCount,
  type SelectedFields,
} from "@t3tools/provider-core/server/usage";
import { withOmoAgentDirectory } from "../binary.ts";
import type { OmoSettings } from "../settings.ts";
import { record, string } from "./rpc.ts";

const ScanState = Schema.Struct({ sessionId: Schema.mutableKey(Schema.String) });
type ScanState = typeof ScanState.Type;

function parseLine(line: string, state: ScanState) {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch (error) {
    if (error instanceof SyntaxError) return [];
    throw error;
  }
  return parseProjected(value, state);
}

function parseProjected(value: unknown, state: ScanState) {
  const entry = record(value);
  if (entry["type"] === "session") {
    state.sessionId = string(entry["id"]) ?? "";
    return [];
  }
  if (entry["type"] !== "message") return [];
  const message = record(entry["message"]);
  const usage = record(message["usage"]);
  const model = string(message["model"]);
  const provider = string(message["provider"]);
  const timestampMs = parseTimestampMs(entry["timestamp"]);
  if (
    message["role"] !== "assistant" ||
    !model ||
    !state.sessionId ||
    timestampMs === null ||
    !Object.keys(usage).length
  )
    return [];
  const cost = record(usage["cost"])["total"];
  return [
    {
      provider: "omo" as const,
      model: provider ? `${provider}/${model}` : model,
      timestampMs,
      sessionId: state.sessionId,
      dedupeKey: string(entry["id"]) ?? null,
      totals: {
        uncachedInputTokens: tokenCount(usage["input"]),
        cachedInputTokens: tokenCount(usage["cacheRead"]),
        cacheCreationTokens: tokenCount(usage["cacheWrite"]),
        outputTokens: tokenCount(usage["output"]),
        reasoningTokens: tokenCount(usage["reasoning"]),
      },
      reportedCostUsd: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null,
      speed: "standard" as const,
    },
  ];
}

// Keep native usage tagged as OmO rather than coercing it into the shared wire contract's Pi kind.
export const omoUsageReader = {
  kind: "transcripts",
  provider: "omo",
  format: {
    selectFields: {
      type: true,
      id: true,
      timestamp: true,
      message: {
        role: true,
        provider: true,
        model: true,
        usage: {
          input: true,
          output: true,
          cacheRead: true,
          cacheWrite: true,
          reasoning: true,
          cost: { total: true },
        },
      },
    } satisfies SelectedFields,
    usageMarkers: ['"usage"', '"session"'],
    state: { initial: (): ScanState => ({ sessionId: "" }), schema: ScanState },
    parseLine,
    parseProjected,
  },
  rateModel: (model: string) => model.slice(model.indexOf("/") + 1),
  directories: Effect.fn("omoUsageReader.directories")(function* ({
    config,
    environment,
  }: {
    readonly config: OmoSettings | undefined;
    readonly environment: NodeJS.ProcessEnv;
  }) {
    const path = yield* Path.Path;
    const home = environment["HOME"] || NodeOS.homedir();
    // Casual and Complex are separate instances, each with its own agent folder.
    const agent =
      withOmoAgentDirectory(environment, config, home)["OMO_CODING_AGENT_DIR"] ||
      environment["SENPI_CODING_AGENT_DIR"]?.trim() ||
      environment["PI_CODING_AGENT_DIR"]?.trim() ||
      path.join(home, ".omo", "agent");
    const sessions = environment["PI_CODING_AGENT_SESSION_DIR"]?.trim();
    return [{ dir: sessions ? path.resolve(sessions) : path.join(agent, "sessions") }];
  }),
} as const;
