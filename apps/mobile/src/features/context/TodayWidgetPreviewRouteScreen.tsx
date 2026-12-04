import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import { todayItemsAtom, type TodayItem } from "./contextService";

function TodayWidgetTile(props: {
  readonly state: "items" | "signedOut" | "unavailable";
  readonly items: ReadonlyArray<TodayItem>;
  readonly medium?: boolean;
}) {
  const gt = useGT();
  const visible = props.items.slice(0, props.medium ? 3 : 4);
  return (
    <View
      className="flex-row rounded-[22px] border border-border bg-grouped-card p-4"
      style={{ width: props.medium ? 348 : 170, height: 170 }}
    >
      <View className="min-w-0 flex-1 gap-1.5">
        <Text className="text-base font-t3-bold text-primary-text">{gt("Today")}</Text>
        {props.state === "signedOut" ? (
          <Text className="text-xs leading-4 text-foreground-muted">
            {gt("Sign in to Friday on this iPhone to see your Today list.")}
          </Text>
        ) : props.state === "unavailable" ? (
          <Text className="text-xs leading-4 text-foreground-muted">
            {gt("Friday could not load your Today list. It will try again soon.")}
          </Text>
        ) : visible.length === 0 ? (
          <Text className="text-xs text-foreground-muted">{gt("Nothing on Today.")}</Text>
        ) : (
          visible.map((item) => (
            <View key={item.id} className="flex-row items-start gap-1.5">
              <View className="pt-0.5">
                <SymbolView
                  name={item.done ? "checkmark.circle.fill" : "circle"}
                  size={12}
                  tintColorClassName={item.done ? "accent-foreground-muted" : "accent-primary-text"}
                />
              </View>
              <Text
                className={
                  item.done
                    ? "flex-1 text-xs text-foreground-muted line-through"
                    : "flex-1 text-xs text-foreground"
                }
                numberOfLines={props.medium ? 1 : 2}
              >
                {item.text}
              </Text>
            </View>
          ))
        )}
      </View>

      {props.medium ? (
        <View className="ml-3 size-[52px] items-center justify-center rounded-full bg-primary/15">
          <SymbolView name="bubble.left" size={20} tintColorClassName="accent-primary-text" />
        </View>
      ) : null}
    </View>
  );
}

function SignedInTiles() {
  const result = useAtomValue(todayItemsAtom);
  if (AsyncResult.isInitial(result)) {
    return <AppActivityIndicator colorClassName="accent-foreground-muted" />;
  }
  const loadedItems = AsyncResult.getOrElse(result, () => null);
  const state = loadedItems === null ? "unavailable" : "items";
  const items = loadedItems ?? [];
  return (
    <>
      <TodayWidgetTile state={state} items={items} />
      <TodayWidgetTile state={state} items={items} medium />
      <TodayWidgetTile state="signedOut" items={[]} />
    </>
  );
}

export function TodayWidgetPreviewRouteScreen() {
  const gt = useGT();
  const account = useFridayCloudAccount();
  return (
    <View className="flex-1 bg-screen">
      <NativeStackScreenOptions options={{ title: gt("Today Widget"), headerShown: true }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-screen"
        contentContainerClassName="items-center gap-6 px-4 py-8"
      >
        {account.signedIn ? (
          <SignedInTiles />
        ) : (
          <>
            <TodayWidgetTile state="signedOut" items={[]} />
            <TodayWidgetTile state="signedOut" items={[]} medium />
          </>
        )}
      </ScrollView>
    </View>
  );
}
