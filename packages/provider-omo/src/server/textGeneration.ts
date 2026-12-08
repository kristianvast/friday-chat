import { TextGenerationError } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ops from "@t3tools/provider-core/server/textGenerationOperations";
import { applySelection, connectOmo, record, string, supportsSessionModelScope } from "./rpc.ts";

export function makeTextGeneration(
  binary: string | (() => string),
  env: NodeJS.ProcessEnv,
  enabled: boolean,
) {
  const run: Ops.Runner = (request) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { operation, cwd, modelSelection, prompt } = request;
        const fail = (detail?: string) =>
          new TextGenerationError({
            operation,
            detail: detail || "OmO background generation failed or timed out.",
          });
        if (!enabled) return yield* fail();
        const resolvedBinary = typeof binary === "function" ? binary() : binary;
        const runSync = Effect.runSyncWith(yield* Effect.context<never>());
        const end = yield* Deferred.make<void, TextGenerationError>();
        let failed = false;
        let lastError: string | undefined;
        const rpc = yield* Effect.acquireRelease(
          Effect.sync(() =>
            connectOmo({
              binary: resolvedBinary,
              cwd,
              env,
              tools: false,
              ephemeral: true,
              preset: "read-only",
              maxOutputBytes: 8 * 1024 * 1024,
              onExit: () => runSync(Deferred.fail(end, fail(lastError))),
              onEvent(event) {
                if (event.type === "message_end" && record(event.message).role === "assistant") {
                  const message = record(event.message);
                  const stop = message.stopReason;
                  failed = stop === "error" || stop === "aborted";
                  if (stop === "error") lastError = string(message.errorMessage) ?? lastError;
                }
                if (event.type === "agent_end") {
                  const last = Array.isArray(event.messages)
                    ? event.messages.map(record).findLast((m) => m.role === "assistant")
                    : undefined;
                  if (last) {
                    failed = last.stopReason === "error" || last.stopReason === "aborted";
                    if (last.stopReason === "error") {
                      lastError =
                        string(last.errorMessage) ??
                        string(record(event.failure).reason) ??
                        lastError;
                    } else {
                      lastError = undefined;
                    }
                  }
                }
                if (event.type === "agent_settled") {
                  runSync(
                    failed ? Deferred.fail(end, fail(lastError)) : Deferred.succeed(end, undefined),
                  );
                }
              },
            }),
          ),
          (r) => Effect.sync(r.close),
        );
        const invoke = <A>(op: (signal: AbortSignal) => Promise<A>) =>
          Effect.tryPromise({
            try: op,
            catch: (error) => fail(error instanceof Error ? error.message : undefined),
          });
        const sessionScope = yield* Effect.promise(() => supportsSessionModelScope(rpc));
        yield* invoke((signal) => applySelection(rpc, modelSelection, signal, { sessionScope }));
        yield* invoke((signal) => rpc.request({ type: "prompt", message: prompt }, signal));
        yield* Deferred.await(end).pipe(
          Effect.timeoutOrElse({
            duration: "3 minutes",
            orElse: () => Effect.fail(fail(lastError)),
          }),
        );
        const text = string(
          record(
            yield* invoke((signal) => rpc.request({ type: "get_last_assistant_text" }, signal)),
          ).text,
        );
        if (!text) return yield* fail();
        return yield* Ops.decodeJsonReply(request, "OmO", text);
      }),
    );
  return Ops.fromRunner("OmoTextGeneration", Ops.withoutInvestigation("OmO", run));
}
