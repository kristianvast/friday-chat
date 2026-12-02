import { TextGenerationError } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ops from "@t3tools/provider-core/server/textGenerationOperations";
import { applySelection, connectOmo, record, string } from "./rpc.ts";

export function makeTextGeneration(binary: string, env: NodeJS.ProcessEnv, enabled: boolean) {
  const run: Ops.Runner = (request) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { operation, cwd, modelSelection, prompt } = request;
        const fail = () =>
          new TextGenerationError({
            operation,
            detail: "OmO background generation failed or timed out.",
          });
        if (!enabled) return yield* fail();
        const runSync = Effect.runSyncWith(yield* Effect.context<never>());
        const end = yield* Deferred.make<void, TextGenerationError>();
        let failed = false;
        const rpc = yield* Effect.acquireRelease(
          Effect.sync(() =>
            connectOmo({
              binary,
              cwd,
              env,
              tools: false,
              ephemeral: true,
              preset: "read-only",
              maxOutputBytes: 8 * 1024 * 1024,
              onExit: () => runSync(Deferred.fail(end, fail())),
              onEvent(event) {
                if (event.type === "message_end" && record(event.message).role === "assistant") {
                  const stop = record(event.message).stopReason;
                  failed = stop === "error" || stop === "aborted";
                }
                if (event.type === "agent_end") {
                  const last = Array.isArray(event.messages)
                    ? event.messages.map(record).findLast((m) => m.role === "assistant")
                    : undefined;
                  if (last) failed = last.stopReason === "error" || last.stopReason === "aborted";
                }
                if (event.type === "agent_settled") {
                  runSync(failed ? Deferred.fail(end, fail()) : Deferred.succeed(end, undefined));
                }
              },
            }),
          ),
          (r) => Effect.sync(r.close),
        );
        const invoke = <A>(op: (signal: AbortSignal) => Promise<A>) =>
          Effect.tryPromise({ try: op, catch: fail });
        yield* invoke((signal) => applySelection(rpc, modelSelection, signal));
        yield* invoke((signal) => rpc.request({ type: "prompt", message: prompt }, signal));
        yield* Deferred.await(end).pipe(Effect.timeout("3 minutes"), Effect.mapError(fail));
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
