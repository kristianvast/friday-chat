import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { T } from "gt-react";
import { AlertCircleIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";

export class FridayReadError extends Schema.TaggedError<
  FridayReadError,
  { readonly brand: unique symbol }
>()("FridayReadError", {
  detail: Schema.String,
}) {}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

const isFridayReadError = Schema.is(FridayReadError);

export function asyncResultError<A>(
  result: AsyncResult.AsyncResult<A, FridayReadError>,
  fallback: string,
): string | null {
  if (!AsyncResult.isFailure(result)) return null;
  const squashed = Cause.squash(result.cause);
  if (isFridayReadError(squashed)) {
    return squashed.detail.trim().length > 0 ? squashed.detail : fallback;
  }
  return errorMessage(squashed, fallback);
}

export function useFridayRead<A>(
  key: unknown,
  load: () => Promise<A>,
): readonly [AsyncResult.AsyncResult<A, FridayReadError>, () => void] {
  const make = (currentKey: unknown) => ({
    key: currentKey,
    atom: Atom.make(
      Effect.tryPromise({
        try: load,
        catch: (cause) => new FridayReadError({ detail: errorMessage(cause, "") }),
      }),
    ),
  });
  const [current, setCurrent] = useState(() => make(key));
  if (current.key !== key) setCurrent(make(key));
  return [useAtomValue(current.atom), useAtomRefresh(current.atom)] as const;
}

export function FridayLoadingRow({ label }: { readonly label: string }) {
  return (
    <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground sm:px-4">
      <Spinner size="sm" tone="muted" />
      <span>{label}</span>
    </div>
  );
}

export function FridayErrorRow({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 text-sm sm:px-4">
      <div className="flex min-w-0 items-center gap-2 text-destructive-foreground">
        <AlertCircleIcon className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 wrap-anywhere">{message}</span>
      </div>
      {onRetry ? (
        <Button size="xs" variant="outline" onClick={onRetry}>
          <RefreshCwIcon className="size-3" aria-hidden />
          <T>Retry</T>
        </Button>
      ) : null}
    </div>
  );
}

export function FridayEmptyRow({
  title,
  description,
}: {
  readonly title: string;
  readonly description?: string;
}) {
  return (
    <div className="space-y-1 px-3 py-4 sm:px-4">
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}

export function openExternalUrl(url: string): void {
  if (typeof window !== "undefined" && window.desktopBridge) {
    void window.desktopBridge.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
