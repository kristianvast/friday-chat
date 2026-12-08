import { useSyncExternalStore } from "react";

import { pendingDraftWork } from "../chat/pendingDraftWork";

// A prompt link's files load after its draft opens, so the draft's composer stages them when
// they land; sending waits for them meanwhile.
const pending = new Map<string, Promise<File[]>>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const notify = () => {
  for (const listener of listeners) listener();
};

export function queueLinkedDraftFiles(draftKey: string, files: Promise<File[]>): void {
  pendingDraftWork.begin(draftKey);
  pending.set(
    draftKey,
    files.finally(() => pendingDraftWork.end(draftKey)),
  );
  notify();
}

export function takeLinkedDraftFiles(draftKey: string): void {
  if (pending.delete(draftKey)) notify();
}

export function useLinkedDraftFiles(draftKey: string): Promise<File[]> | undefined {
  return useSyncExternalStore(subscribe, () => pending.get(draftKey));
}
