import { CommonActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { FridayMark } from "../../components/FridayMark";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import { useFridayChat } from "./fridayChatRuntime";

export function FridayHomeEntry() {
  const gt = useGT();
  const navigation = useNavigation();
  const account = useFridayCloudAccount();
  const chat = useFridayChat();
  const nav = navigation as unknown as {
    navigate: (name: string, params?: Record<string, unknown>) => void;
  };

  const subtitle = account.signedIn
    ? chat.summaries[0]?.title || gt("Ask Friday anything")
    : gt("Sign in to Friday Cloud");

  const openFridayChat = () => {
    if (!account.signedIn) {
      nav.navigate("SettingsFridayAccount");
      return;
    }
    navigation.dispatch(
      CommonActions.reset({
        index: 0,
        routes: [{ name: "FridayChat" }],
      }),
    );
  };

  return (
    <View className="px-4 pb-2 pt-2">
      <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-grouped-card px-3 py-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Friday")}
          onPress={openFridayChat}
          className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
        >
          <FridayMark size={34} />
          <View className="min-w-0 flex-1">
            <Text className="text-base font-t3-bold text-foreground" numberOfLines={1}>
              {gt("Friday")}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
        </Pressable>

        {account.signedIn ? (
          <View className="flex-row items-center gap-1">
            <IconButton
              accessibilityLabel={gt("Voice mode")}
              icon="mic"
              variant="tonal"
              onPress={() => nav.navigate("FridayVoice")}
            />
            <IconButton
              accessibilityLabel={gt("Context")}
              icon="brain"
              variant="tonal"
              onPress={() => nav.navigate("FridayContext")}
            />
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Sign in")}
            onPress={openFridayChat}
            className="flex-row items-center gap-1 rounded-full bg-primary px-3 py-1.5 active:opacity-70"
          >
            <Text className="text-xs font-t3-medium text-primary-foreground">{gt("Sign in")}</Text>
            <SymbolView
              name="chevron.right"
              size={11}
              tintColorClassName="accent-primary-foreground"
            />
          </Pressable>
        )}
      </View>
    </View>
  );
}
