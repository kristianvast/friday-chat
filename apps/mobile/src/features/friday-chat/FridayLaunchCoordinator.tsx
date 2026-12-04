import { CommonActions } from "@react-navigation/native";
import { useEffect } from "react";
import { AppState } from "react-native";

import { rootNavigationRef } from "../../lib/rootNavigation";
import { getFridayLaunchArg, takePendingFridayIntentAction } from "../../native/fridayNative";
import { publishTodayWidget } from "../../widgets/publishTodayWidget";
import { useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import { fetchTodayItems } from "../context/contextService";

function navigateWhenReady(name: string, params?: Record<string, unknown>): void {
  const attempt = (triesLeft: number) => {
    if (rootNavigationRef.isReady()) {
      rootNavigationRef.dispatch(CommonActions.navigate({ name, params }));
      return;
    }
    if (triesLeft > 0) {
      setTimeout(() => attempt(triesLeft - 1), 100);
    }
  };
  attempt(40);
}

function handlePendingIntent(): boolean {
  const pending = takePendingFridayIntentAction();
  if (!pending) return false;
  if (pending.type === "voice") {
    navigateWhenReady("FridayVoice");
    return true;
  }
  if (pending.type === "ask") {
    navigateWhenReady("FridayChat", { ask: pending.text ?? "" });
    return true;
  }
  return false;
}

export function FridayLaunchCoordinator() {
  const account = useFridayCloudAccount();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- routes native launch arguments and Siri intents once the sign-in has loaded
  useEffect(() => {
    if (!account.hydrated) return;

    const widgetPreview = getFridayLaunchArg("widgetPreview");
    if (widgetPreview === "YES" || widgetPreview === "1") {
      navigateWhenReady("FridayWidgetPreview");
      return;
    }

    const voiceArg = getFridayLaunchArg("voice");
    if (voiceArg === "YES" || voiceArg === "1") {
      navigateWhenReady("FridayVoice");
      return;
    }

    const contextTab = getFridayLaunchArg("context");
    if (contextTab) {
      navigateWhenReady("FridayContext", { tab: contextTab });
      return;
    }

    const askArg = getFridayLaunchArg("ask");
    if (askArg) {
      navigateWhenReady("FridayChat", { ask: askArg });
      return;
    }

    const authArg = getFridayLaunchArg("fridayAuth");
    if (authArg === "YES" || authArg === "1") {
      navigateWhenReady("SettingsFridayAccount");
      return;
    }

    handlePendingIntent();
  }, [account.hydrated]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the Today widget and pending intents in step with sign-in and app foregrounding
  useEffect(() => {
    if (!account.hydrated) return;
    const syncWidget = () => {
      if (!account.signedIn) {
        void publishTodayWidget({ kind: "signedOut" });
        return;
      }
      void fetchTodayItems()
        .then((items) => publishTodayWidget({ kind: "items", items }))
        .catch(() => publishTodayWidget({ kind: "unavailable" }));
    };
    syncWidget();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        handlePendingIntent();
        syncWidget();
      }
    });
    return () => sub.remove();
  }, [account.hydrated, account.signedIn]);

  return null;
}
