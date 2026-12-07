import { Directory, File, Paths } from "expo-file-system";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";

import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { workspaceConnections } from "../../state/workspace";
import {
  createUnpairedDispatchFlusher,
  isFridayComposerTarget,
  resolveMacAgentTarget,
  type FridayComposerTarget,
  type MacAgentTarget,
  type ResolvedMacAgentTarget,
  type UnpairedDispatchStore,
} from "./macAgentTarget";

export type { FridayComposerTarget, MacAgentTarget } from "./macAgentTarget";
export {
  buildMacAgentOutboxMessage,
  createUnpairedDispatchFlusher,
  isFridayComposerTarget,
  providerInstanceIdForTarget,
  resolveMacAgentTarget,
} from "./macAgentTarget";

const TARGET_STORAGE_FILE = "composer-target.json";

function readStoredComposerTarget(): FridayComposerTarget {
  try {
    const dir = new Directory(Paths.document, "friday-chats");
    const file = new File(dir, TARGET_STORAGE_FILE);
    if (!file.exists) return "friday";
    const parsed = JSON.parse(file.textSync()) as { readonly target?: unknown };
    return isFridayComposerTarget(parsed.target) ? parsed.target : "friday";
  } catch {
    return "friday";
  }
}

function writeStoredComposerTarget(target: FridayComposerTarget): void {
  try {
    const dir = new Directory(Paths.document, "friday-chats");
    if (!dir.exists) dir.create({ intermediates: true });
    const file = new File(dir, TARGET_STORAGE_FILE);
    file.write(JSON.stringify({ target }));
  } catch {}
}

let currentComposerTarget: FridayComposerTarget | null = null;
const composerTargetListeners = new Set<() => void>();

export function getFridayComposerTarget(): FridayComposerTarget {
  if (currentComposerTarget === null) {
    currentComposerTarget = readStoredComposerTarget();
  }
  return currentComposerTarget;
}

export function setFridayComposerTarget(target: FridayComposerTarget): void {
  if (currentComposerTarget === target) return;
  currentComposerTarget = target;
  writeStoredComposerTarget(target);
  for (const listener of composerTargetListeners) listener();
}

function subscribeComposerTarget(listener: () => void): () => void {
  composerTargetListeners.add(listener);
  return () => {
    composerTargetListeners.delete(listener);
  };
}

export function useFridayComposerTarget(): readonly [
  FridayComposerTarget,
  (target: FridayComposerTarget) => void,
] {
  const target = useSyncExternalStore(subscribeComposerTarget, getFridayComposerTarget);
  return [target, setFridayComposerTarget] as const;
}

function resolveCurrentMacAgentTarget(target: MacAgentTarget): ResolvedMacAgentTarget | null {
  const environments = appAtomRegistry.get(workspaceConnections.environmentsAtom);
  const projects = appAtomRegistry.get(environmentProjects.projectsAtom);
  const serverConfigs = appAtomRegistry.get(environmentServerConfigsAtom);
  const prefs = appAtomRegistry.get(mobilePreferencesAtom);
  const lastProject = AsyncResult.isSuccess(prefs) ? prefs.value.lastThreadProject : undefined;
  return resolveMacAgentTarget({
    target,
    environments,
    projects,
    serverConfigs,
    lastProject,
  });
}

let activeFlusher: (() => Promise<number>) | null = null;
let flushSubscriptionsInstalled = false;

export function installUnpairedAgentDispatchFlush(store: UnpairedDispatchStore): void {
  activeFlusher = createUnpairedDispatchFlusher({
    store,
    resolveTarget: resolveCurrentMacAgentTarget,
    enqueue: enqueueThreadOutboxMessage,
    makeMetadata: makeTurnCommandMetadata,
  });
  if (!flushSubscriptionsInstalled) {
    flushSubscriptionsInstalled = true;
    appAtomRegistry.subscribe(environmentProjects.projectsAtom, () => {
      void activeFlusher?.();
    });
    appAtomRegistry.subscribe(workspaceConnections.environmentsAtom, () => {
      void activeFlusher?.();
    });
  }
  void activeFlusher();
}

export async function flushUnpairedAgentDispatches(store: UnpairedDispatchStore): Promise<number> {
  if (!activeFlusher) {
    installUnpairedAgentDispatchFlush(store);
  }
  return (await activeFlusher?.()) ?? 0;
}
