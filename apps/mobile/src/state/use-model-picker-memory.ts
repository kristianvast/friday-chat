import {
  readModelPickerMemory,
  writeModelPickerMemory,
  type ModelPickerMemoryScope,
  type ModelPickerViewMemory,
} from "@t3tools/shared/modelPickerMemory";

import { appAtomRegistry } from "./atom-registry";
import { modelPickerMemoryAtom, schedulePersistComposerState } from "./use-composer-drafts";

export function getRememberedMobileModelPickerView(
  scope: ModelPickerMemoryScope | undefined,
): ModelPickerViewMemory {
  return readModelPickerMemory(appAtomRegistry.get(modelPickerMemoryAtom), scope);
}

export function rememberMobileModelPickerView(
  scope: ModelPickerMemoryScope | undefined,
  patch: ModelPickerViewMemory,
): void {
  const current = appAtomRegistry.get(modelPickerMemoryAtom);
  const next = writeModelPickerMemory(current, scope, patch);
  if (next !== current) {
    appAtomRegistry.set(modelPickerMemoryAtom, next);
    schedulePersistComposerState();
  }
}
