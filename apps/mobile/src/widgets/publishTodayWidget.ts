import type { TodayWidgetItem } from "./TodayWidget";

export type TodayWidgetSource =
  | { readonly kind: "items"; readonly items: ReadonlyArray<TodayWidgetItem> }
  | { readonly kind: "signedOut" }
  | { readonly kind: "unavailable" };

export async function publishTodayWidget(_source: TodayWidgetSource): Promise<void> {}
