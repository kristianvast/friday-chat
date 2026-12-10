import { requireOptionalNativeModule } from "expo";
import { msg } from "gt-react-native";

import { m } from "../i18n/messages";
import type { TodayWidgetItem, TodayWidgetProps } from "./TodayWidget";
import { publishAndroidWidgetSnapshot } from "./androidWidgetSnapshot";

export type TodayWidgetSource =
  | { readonly kind: "items"; readonly items: ReadonlyArray<TodayWidgetItem> }
  | { readonly kind: "signedOut" }
  | { readonly kind: "unavailable" };

export async function publishTodayWidget(source: TodayWidgetSource): Promise<void> {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const text = {
    title: m(msg("Today")),
    signedOut: m(msg("Sign in to Friday to see your Today list.")),
    unavailable: m(msg("Open Friday to load your Today list.")),
    empty: m(msg("Nothing on Today.")),
  };
  const props: TodayWidgetProps = {
    state: source.kind,
    items: source.kind === "items" ? source.items : [],
    text,
  };

  try {
    const { default: widget } = await import("./TodayWidget.android");
    publishAndroidWidgetSnapshot("TodayWidget", props, () => widget.updateSnapshot(props));
  } catch {}
}
