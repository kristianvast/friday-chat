import { requireOptionalNativeModule } from "expo";
import { msg } from "gt-react-native";

import { m } from "../i18n/messages";

import { writeFridayAppGroupValue } from "../native/fridayNative";
import type { TodayWidgetItem, TodayWidgetProps } from "./TodayWidget";

export type TodayWidgetSource =
  | { readonly kind: "items"; readonly items: ReadonlyArray<TodayWidgetItem> }
  | { readonly kind: "signedOut" }
  | { readonly kind: "unavailable" };

export async function publishTodayWidget(source: TodayWidgetSource): Promise<void> {
  const text = {
    title: m(msg("Today")),
    signedOut: m(msg("Sign in to Friday on this iPhone to see your Today list.")),
    unavailable: m(msg("Open Friday to load your Today list.")),
    empty: m(msg("Nothing on Today.")),
  };
  const props: TodayWidgetProps =
    source.kind === "items"
      ? { state: "items", items: source.items, text }
      : { state: source.kind, items: [], text };

  writeFridayAppGroupValue("friday.todaySnapshot", JSON.stringify(props));

  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  try {
    const { default: widget } = await import("./TodayWidget");
    widget.updateSnapshot(props);
  } catch {}
}
