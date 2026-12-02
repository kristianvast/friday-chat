import type { OrchestrationV2ProviderThread as Thread } from "@t3tools/contracts";
import { ProviderThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { OMO_PROVIDER as driver } from "./capabilities.ts";
import { record, string } from "./rpc.ts";
import { ref, now } from "./turn.ts";
export const invalid = (detail: string) =>
  new Adapter.ProviderAdapterProtocolError({ driver, detail });
export type Request = (
  cmd: Record<string, unknown>,
) => Effect.Effect<unknown, Adapter.ProviderAdapterProtocolError>;
export function history(request: Request, busy: () => boolean, bind: (t: Thread) => void) {
  const state = () => request({ type: "get_state" }).pipe(Effect.map(record));
  const switchTo = Effect.fnUntraced(function* (t: Thread) {
    if (busy()) return yield* invalid("Cannot change OmO history during a turn");
    const file = t.nativeThreadRef?.nativeId;
    if (!file) return yield* invalid("Missing native OmO session");
    if ((yield* state()).sessionFile !== file) {
      const reply = record(yield* request({ type: "switch_session", sessionPath: file }));
      if (reply.cancelled || (yield* state()).sessionFile !== file)
        return yield* invalid("OmO did not restore the requested session");
    }
  });
  const head = () =>
    request({ type: "get_entries", tail: 1 }).pipe(
      Effect.map((r) => string(record(r).leafId) ?? null),
    );
  const snapshot = Effect.fnUntraced(function* (t: Thread) {
    const id = yield* head();
    const providerThread = {
      ...t,
      nativeConversationHeadRef: id ? ref(id) : null,
      updatedAt: now(),
    };
    bind(providerThread);
    return { providerThread, messages: [], runtimeRequests: [] };
  });
  const navigate = Effect.fnUntraced(function* (id: string) {
    const leaf = yield* head();
    if (leaf === id) return;
    const reply = record(
      yield* request({
        type: "navigate_tree",
        entryId: id,
        intent: "resume",
        ...(leaf ? { expectedLeafId: leaf } : {}),
      }),
    );
    if (reply.outcome !== "navigated" || reply.leafId !== id)
      return yield* invalid("OmO did not navigate to the checkpoint");
  });
  const api: Pick<
    Adapter.ProviderAdapterV2SessionRuntime,
    "readThreadSnapshot" | "rollbackThread" | "forkThread"
  > = {
    readThreadSnapshot: Effect.fnUntraced(function* ({ providerThread }) {
      yield* switchTo(providerThread);
      return yield* snapshot(providerThread);
    }),
    rollbackThread: Effect.fnUntraced(function* ({ providerThread, target }) {
      yield* switchTo(providerThread);
      if (target.type === "thread_start") {
        const r = record(yield* request({ type: "new_session" }));
        if (r.cancelled) return yield* invalid("OmO cancelled rollback");
      } else {
        const id = target.providerTurn.nativeTurnRef?.nativeId;
        if (!id || target.providerTurn.providerThreadId !== providerThread.id)
          return yield* invalid("Missing OmO checkpoint entry");
        yield* navigate(id);
      }
      const file = string((yield* state()).sessionFile);
      if (!file) return yield* invalid("OmO returned no persistent session");
      return yield* snapshot({ ...providerThread, nativeThreadRef: ref(file), contextUsage: null });
    }),
    forkThread: Effect.fnUntraced(function* (input) {
      const source = input.sourceProviderThread;
      yield* switchTo(source);
      const id = input.sourceProviderTurns?.find((t) => t.id === input.providerTurnId)
        ?.nativeTurnRef?.nativeId;
      if (input.providerTurnId && !id) return yield* invalid("Missing source checkpoint");
      // Clone first: navigating the source would move the original thread's durable leaf.
      const r = record(yield* request({ type: "clone" }));
      if (r.cancelled) return yield* invalid("OmO cancelled fork");
      const file = string((yield* state()).sessionFile);
      if (!file || file === source.nativeThreadRef?.nativeId)
        return yield* invalid("OmO did not fork the session");
      if (id) yield* navigate(id);
      const stamp = now(),
        fork = {
          ...source,
          id: ProviderThreadId.make(yield* randomUuidV4),
          appThreadId: input.targetThreadId,
          ownerNodeId: input.ownerNodeId ?? null,
          nativeThreadRef: ref(file),
          contextUsage: null,
          pendingBackgroundTasks: [],
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          createdAt: stamp,
          updatedAt: stamp,
          forkedFrom: {
            providerThreadId: source.id,
            ...(input.providerTurnId ? { providerTurnId: input.providerTurnId } : {}),
          },
        };
      return (yield* snapshot(fork)).providerThread;
    }),
  };
  return { api, switchTo };
}
