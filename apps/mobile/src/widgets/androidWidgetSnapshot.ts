import { requireOptionalNativeModule } from "expo";

interface AndroidWidgetModule {
  readonly updateSnapshot?: (name: string, propsJson: string) => void;
  readonly schedule?: (name: string, deadlines: number[]) => void;
}

export function publishAndroidWidgetSnapshot(
  name: string,
  snapshot: object,
  fallbackUpdate: () => void,
  deadlines?: ReadonlyArray<number>,
): void {
  const widgetModule = requireOptionalNativeModule<AndroidWidgetModule>("T3WidgetExpiry");
  if (typeof widgetModule?.updateSnapshot === "function") {
    widgetModule.updateSnapshot(name, JSON.stringify(snapshot));
  } else {
    fallbackUpdate();
  }
  if (deadlines !== undefined && typeof widgetModule?.schedule === "function") {
    widgetModule.schedule(name, [...deadlines]);
  }
}
