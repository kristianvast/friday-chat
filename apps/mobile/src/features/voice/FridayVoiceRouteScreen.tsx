import { useNavigation } from "@react-navigation/native";
import { useKeepAwake } from "expo-keep-awake";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FridayMark } from "../../components/FridayMark";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { getFridayLaunchArg } from "../../native/fridayNative";
import { FridayVoiceController, useVoiceController } from "./voiceSession";

export function FridayVoiceRouteScreen() {
  useKeepAwake();
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [controller] = useState(() => new FridayVoiceController());
  const state = useVoiceController(controller);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the live voice session runs exactly while this screen is mounted
  useEffect(() => {
    void controller.start();
    const rawSeconds = getFridayLaunchArg("voiceSeconds");
    const seconds = rawSeconds ? Number(rawSeconds) : Number.NaN;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (Number.isFinite(seconds) && seconds > 0) {
      timer = setTimeout(() => {
        controller.stop();
        if (navigation.canGoBack()) navigation.goBack();
      }, seconds * 1000);
    }
    return () => {
      if (timer) clearTimeout(timer);
      controller.stop();
    };
  }, [controller, navigation]);

  const activeLevel = state.phase === "speaking" ? state.outputLevel : state.inputLevel;
  const orbSize = 180 + Math.round(Math.min(1, activeLevel) * 44);
  const statusLabel =
    state.phase === "connecting"
      ? gt("Connecting")
      : state.phase === "listening"
        ? state.muted
          ? gt("Muted")
          : gt("Listening")
        : state.phase === "speaking"
          ? gt("Speaking")
          : gt("Ended");

  const caption = state.phase === "ended" && state.error ? state.error : state.line;
  const isEnded = state.phase === "ended";

  const handleClose = () => {
    controller.stop();
    if (navigation.canGoBack()) navigation.goBack();
  };

  return (
    <View
      className="flex-1 items-center justify-between bg-screen px-8"
      style={{
        paddingTop: Math.max(insets.top, 24) + 16,
        paddingBottom: Math.max(insets.bottom, 24) + 16,
      }}
    >
      <Text className="text-base font-t3-bold tracking-wide text-primary-text">{statusLabel}</Text>

      <View className="items-center justify-center" style={{ width: 260, height: 260 }}>
        <View
          className="items-center justify-center rounded-full bg-primary/15"
          style={{ width: orbSize, height: orbSize }}
        >
          <View className="items-center justify-center rounded-full border border-border bg-grouped-card p-7">
            <FridayMark size={72} />
          </View>
        </View>
      </View>

      <View className="w-full items-center gap-8">
        <Text
          className="min-h-[72px] text-center text-lg leading-7 text-foreground"
          numberOfLines={3}
        >
          {caption || (state.phase === "listening" ? gt("Speak to Friday…") : "")}
        </Text>

        <View className="flex-row items-center justify-center gap-16">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={state.muted ? gt("Unmute") : gt("Mute")}
            disabled={isEnded}
            onPress={() => controller.toggleMute()}
            className={
              state.muted
                ? "size-[68px] items-center justify-center rounded-full bg-primary active:opacity-70"
                : "size-[68px] items-center justify-center rounded-full border border-border bg-grouped-card active:opacity-70"
            }
            style={{ opacity: isEnded ? 0.4 : 1 }}
          >
            <SymbolView
              name={state.muted ? "slash.circle" : "mic"}
              size={24}
              tintColorClassName={state.muted ? "accent-primary-foreground" : "accent-foreground"}
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("End")}
            onPress={handleClose}
            className="size-[68px] items-center justify-center rounded-full bg-danger active:opacity-70"
          >
            <SymbolView name="xmark" size={24} tintColorClassName="accent-danger-foreground" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}
