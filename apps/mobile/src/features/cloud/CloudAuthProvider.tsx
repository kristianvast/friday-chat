import { useEffect, type ReactNode } from "react";
import * as Linking from "expo-linking";
import { AppState } from "react-native";

import { getFridayLaunchArg } from "../../native/fridayNative";
import { fridayCloudAccount, useFridayCloudAccount } from "./fridayCloudAccount";
import { syncFacePreferences } from "../friday-chat/facePreferences";
import { connectMacThroughFridayCloud } from "./fridayCloudMacLink";
import {
  resetFridayPushCache,
  startFridayPushListeners,
  syncFridayPushRegistration,
} from "./fridayPush";

async function runDebugIntentRemember(): Promise<void> {
  const text = getFridayLaunchArg("intentRemember")?.trim();
  if (!text) return;
  try {
    const idToken = await fridayCloudAccount.getIdToken();
    await fetch(`${fridayCloudAccount.contextURL}/v1/context/tool`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "friday_remember",
        arguments: { text },
      }),
    });
  } catch {}
}

export function CloudAuthProvider(props: { readonly children: ReactNode }) {
  const account = useFridayCloudAccount();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to sign-in deep links and push events for the app lifetime
  useEffect(() => {
    void fridayCloudAccount.hydrate().then(() => {
      void runDebugIntentRemember();
    });

    const urlSub = Linking.addEventListener("url", ({ url }) => {
      void fridayCloudAccount.handleAuthCallbackUrl(url);
    });
    const stopPush = startFridayPushListeners();

    return () => {
      urlSub.remove();
      stopPush();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the device push registration in step with the Friday Cloud sign-in
  useEffect(() => {
    if (account.signedIn) {
      void syncFridayPushRegistration();
    } else {
      resetFridayPushCache();
    }
  }, [account.signedIn]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- links the user's Mac and brings Friday's face up to date once signed in, and again whenever the app returns
  useEffect(() => {
    if (!account.signedIn) return;
    const catchUp = () => {
      connectMacThroughFridayCloud();
      void syncFacePreferences();
    };
    catchUp();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") catchUp();
    });
    return () => sub.remove();
  }, [account.signedIn]);

  return props.children;
}
