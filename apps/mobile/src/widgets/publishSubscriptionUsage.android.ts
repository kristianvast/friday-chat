import { requireOptionalNativeModule } from "expo";
import { publishAndroidWidgetSnapshot } from "./androidWidgetSnapshot";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

export async function publishSubscriptionUsage(snapshot: SubscriptionUsageSnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./SubscriptionUsage.android");
  publishAndroidWidgetSnapshot(
    "SubscriptionUsage",
    snapshot,
    () => widget.updateSnapshot(snapshot),
    snapshot.providers.map((provider) => provider.expiresAt).filter((at) => at > 0),
  );
}
