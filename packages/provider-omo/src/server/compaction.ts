import { OMO_PROVIDER as driver } from "./capabilities.ts";
import { record, string } from "./rpc.ts";
import type { TurnContext } from "./turn.ts";

const tokens = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;

const TITLES = {
  running: "Compacting context",
  completed: "Context compacted",
  cancelled: "Context compaction stopped",
  failed: "Context compaction failed",
} as const;

type CompactionStatus = keyof typeof TITLES;

function compactionDetails(data: unknown) {
  const res = record(data),
    summary = string(res.summary),
    beforeTokenCount = tokens(res.tokensBefore),
    afterTokenCount = tokens(res.estimatedTokensAfter);
  return {
    ...(summary ? { summary } : {}),
    ...(beforeTokenCount !== undefined ? { beforeTokenCount } : {}),
    ...(afterTokenCount !== undefined ? { afterTokenCount } : {}),
  };
}

export function turnCompaction(ctx: TurnContext) {
  let count = 0,
    activeId: string | undefined,
    aborted = false,
    settled = false;
  const emit = (
    id: string,
    status: CompactionStatus,
    details: { summary?: string; beforeTokenCount?: number; afterTokenCount?: number } = {},
  ) => {
    const row = ctx.base(id);
    ctx.item({
      ...row,
      type: "compaction",
      driver,
      status,
      title: TITLES[status],
      completedAt: status === "running" ? null : row.updatedAt,
      ...details,
    });
  };
  return {
    wasAborted: () => aborted,
    handle(e: Record<string, unknown>) {
      if (e.type === "compaction_start") {
        if (activeId) emit(activeId, "cancelled");
        activeId = `compaction:${++count}`;
        settled = false;
        emit(activeId, "running");
      }
      if (e.type === "compaction_end") {
        const id = activeId ?? `compaction:${++count}`;
        activeId = undefined;
        settled = true;
        if (e.aborted === true) {
          aborted = true;
          emit(id, "cancelled");
        } else if (e.result == null) {
          const message = string(e.errorMessage) ?? "OmO context compaction failed.";
          emit(id, "failed", { summary: message.slice(0, 1_000) });
        } else {
          emit(id, "completed", compactionDetails(e.result));
        }
      }
    },
    complete(data: unknown) {
      if (settled) return;
      const id = activeId ?? `compaction:${++count}`;
      activeId = undefined;
      settled = true;
      emit(id, "completed", compactionDetails(data));
    },
    fail(message: string, wasAborted = false) {
      if (settled) return;
      const id = activeId ?? `compaction:${++count}`;
      activeId = undefined;
      settled = true;
      if (wasAborted) {
        aborted = true;
        emit(id, "cancelled");
      } else {
        emit(id, "failed", { summary: message.slice(0, 1_000) });
      }
    },
  };
}
