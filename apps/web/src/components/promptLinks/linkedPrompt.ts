import type { LinkedPrompt } from "@t3tools/shared/promptLinks";
import { msg } from "gt-react";

import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";
import { m } from "~/i18n/messages";

import { toastManager } from "../ui/toast";

// The link view opens its draft after navigation, so a new-thread link right behind it would
// unmount it mid-open. The next link waits for this one; a stuck one stops holding it.
const NEW_THREAD_LINK_MAX_WAIT_MS = 15_000;
let pendingSettle: (() => void) | null = null;

export function openingNewThreadLink(): Promise<void> {
  pendingSettle?.();
  return new Promise((resolve) => {
    const settle = () => {
      window.clearTimeout(timeout);
      if (pendingSettle === settle) pendingSettle = null;
      resolve();
    };
    const timeout = window.setTimeout(settle, NEW_THREAD_LINK_MAX_WAIT_MS);
    pendingSettle = settle;
  });
}

/** Taken by the view that mounts for the opening link, so an older view leaving cannot release it. */
export function takeNewThreadLinkSettle(): () => void {
  const settle = pendingSettle ?? (() => undefined);
  pendingSettle = null;
  return settle;
}

export function warnAboutHiddenCharacters(prompt: LinkedPrompt): void {
  if (prompt.hiddenCharacters === 0) return;
  toastManager.add({
    type: "warning",
    title: m(msg("This prompt had hidden characters, it may be malicious")),
    description: m(
      msg(
        "{count, plural, one {T3 Code removed {count} hidden character. Read the prompt before you send it.} other {T3 Code removed {count} hidden characters. Read the prompt before you send it.}}",
        { count: prompt.hiddenCharacters },
      ),
    ),
    timeout: 0,
  });
}

export function placeLinkedPrompt(
  target: ComposerThreadTarget,
  prompt: LinkedPrompt,
  notes: ReadonlyArray<string> = [],
): void {
  warnAboutHiddenCharacters(prompt);
  const place = () => {
    useComposerDraftStore.getState().setPrompt(target, prompt.text);
    toastManager.add({
      type: "info",
      title: m(msg("Prompt added from a link")),
      description: [m(msg("Read it before you send.")), ...notes].join(" "),
    });
  };
  const existing = useComposerDraftStore.getState().getComposerDraft(target)?.prompt ?? "";
  if (existing.trim().length === 0 || existing === prompt.text) {
    place();
    return;
  }
  const id = toastManager.add({
    type: "info",
    title: m(msg("Linked prompt ready")),
    description: m(msg("This thread already has a draft. Replace it with the linked prompt?")),
    timeout: 0,
    actionProps: {
      children: m(msg("Replace draft")),
      onClick: () => {
        toastManager.close(id);
        place();
      },
    },
  });
}
