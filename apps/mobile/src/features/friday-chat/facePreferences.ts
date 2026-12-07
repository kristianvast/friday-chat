import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

import { fridayCloudAccount } from "../cloud/fridayCloudAccount";
import {
  changeFacePreferences,
  DEFAULT_FACE_PREFERENCES,
  parseFacePreferences,
  reconcileFacePreferences,
  type FacePreferences,
} from "./facePreferencesModel";

const listeners = new Set<() => void>();
let current: FacePreferences | null = null;

const storedFile = () => new File(Paths.document, "face-preferences.json");
const nowSeconds = () => Date.now() / 1000;

function readStored(): FacePreferences {
  try {
    const file = storedFile();
    if (!file.exists) return DEFAULT_FACE_PREFERENCES;
    return parseFacePreferences(JSON.parse(file.textSync())) ?? DEFAULT_FACE_PREFERENCES;
  } catch {
    return DEFAULT_FACE_PREFERENCES;
  }
}

export function getFacePreferences(): FacePreferences {
  current ??= readStored();
  return current;
}

function setLocal(next: FacePreferences): void {
  current = next;
  try {
    storedFile().write(JSON.stringify(next));
  } catch {}
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFacePreferences(): FacePreferences {
  return useSyncExternalStore(subscribe, getFacePreferences);
}

async function request(method: "GET" | "PUT", body?: FacePreferences): Promise<Response> {
  return fetch(`${fridayCloudAccount.contextURL}/v1/context/preferences`, {
    method,
    headers: {
      Authorization: `Bearer ${await fridayCloudAccount.getIdToken()}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

async function push(preferences: FacePreferences): Promise<void> {
  const response = await request("PUT", preferences);
  if (!response.ok) return;
  const reply = (await response.json()) as { readonly preferences?: unknown };
  const stored = parseFacePreferences(reply.preferences);
  if (stored && stored.updated > getFacePreferences().updated) setLocal(stored);
}

export async function syncFacePreferences(): Promise<void> {
  if (!fridayCloudAccount.getSnapshot().signedIn) return;
  try {
    const response = await request("GET");
    if (!response.ok && response.status !== 404) return;
    const remote = response.ok ? parseFacePreferences(await response.json()) : null;
    const { apply, push: send } = reconcileFacePreferences(
      getFacePreferences(),
      remote,
      nowSeconds(),
    );
    if (apply) setLocal(apply);
    if (send) {
      if (send.updated !== getFacePreferences().updated) setLocal(send);
      await push(send);
    }
  } catch {}
}

export function setFacePreferences(
  change: Partial<Pick<FacePreferences, "avatar" | "color" | "mood">>,
): void {
  const next = changeFacePreferences(getFacePreferences(), change, nowSeconds());
  setLocal(next);
  if (fridayCloudAccount.getSnapshot().signedIn) void push(next).catch(() => undefined);
}
