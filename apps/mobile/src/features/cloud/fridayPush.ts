import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import { uuidv4 } from "../../lib/uuid";
import { fridayCloudAccount } from "./fridayCloudAccount";

const PUSH_DEVICE_ID_KEY = "friday.pushDeviceID";

let lastSyncedToken: string | null = null;
let cachedDeviceId: string | null = null;
let tokenSub: { remove(): void } | null = null;
let responseSub: { remove(): void } | null = null;
let requested = false;

async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const existing = await SecureStore.getItemAsync(PUSH_DEVICE_ID_KEY);
    if (existing && existing.trim().length > 0) {
      cachedDeviceId = existing.trim();
      return cachedDeviceId;
    }
  } catch {}
  const created = uuidv4().toLowerCase();
  cachedDeviceId = created;
  try {
    await SecureStore.setItemAsync(PUSH_DEVICE_ID_KEY, created);
  } catch {}
  return created;
}

export async function registerFridayPushToken(deviceToken: string): Promise<boolean> {
  const trimmed = deviceToken.trim();
  if (!trimmed || trimmed === lastSyncedToken) return false;
  if (!fridayCloudAccount.getSnapshot().signedIn) return false;
  try {
    const idToken = await fridayCloudAccount.getIdToken();
    const deviceId = await getOrCreateDeviceId();
    const environment = __DEV__ ? "sandbox" : "production";
    const response = await fetch(`${fridayCloudAccount.gatewayURL}/v1/push/register`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        token: trimmed,
        environment,
        deviceId,
      }),
    });
    if (!response.ok) return false;
    lastSyncedToken = trimmed;
    return true;
  } catch {
    return false;
  }
}

export async function syncFridayPushRegistration(requestPermission = false): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  if (!fridayCloudAccount.getSnapshot().signedIn) return false;
  try {
    let perms = await Notifications.getPermissionsAsync();
    if (!perms.granted && requestPermission && !requested) {
      requested = true;
      perms = await Notifications.requestPermissionsAsync();
    }
    if (!perms.granted) return false;
    const token = await Notifications.getDevicePushTokenAsync();
    if (token.type === "ios" && typeof token.data === "string" && token.data.length > 0) {
      return await registerFridayPushToken(token.data);
    }
  } catch {}
  return false;
}

export function startFridayPushListeners(onEventOpen?: (eventId: string) => void): () => void {
  if (Platform.OS !== "ios") return () => {};
  tokenSub?.remove();
  tokenSub = Notifications.addPushTokenListener((token) => {
    if (token.type === "ios" && typeof token.data === "string" && token.data.length > 0) {
      void registerFridayPushToken(token.data);
    }
  });
  responseSub?.remove();
  responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as Record<string, unknown> | undefined;
    const eventId =
      (typeof data?.eventId === "string" && data.eventId) ||
      (typeof data?.event_id === "string" && data.event_id) ||
      null;
    if (eventId && onEventOpen) {
      onEventOpen(eventId);
    }
  });
  return () => {
    tokenSub?.remove();
    tokenSub = null;
    responseSub?.remove();
    responseSub = null;
  };
}

export function resetFridayPushCache(): void {
  lastSyncedToken = null;
}
