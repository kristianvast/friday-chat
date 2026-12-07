import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, { runOnJS } from "react-native-reanimated";

import {
  COMPOSER_BOTTOM_GUTTER,
  ComposerSurface,
  useCompactComposerEditor,
  useComposerBottomInset,
  useComposerChrome,
} from "../../components/ComposerSurface";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ComposerEditor as NativeComposerEditor } from "../../native/T3ComposerEditor";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import type { FridayComposerTarget } from "./composerTarget";
import { DrawerHorizontalScrollGuard } from "./FridayDrawerContainer";
import {
  FRIDAY_ISLAND_COLORS,
  FRIDAY_ISLAND_RADIUS,
  FRIDAY_ISLAND_SPACE,
} from "./fridayIslandTheme";

function openVoice(onOpenVoice: () => void) {
  void Haptics.selectionAsync();
  onOpenVoice();
}

export function FridayChatComposer(props: {
  readonly draft: string;
  readonly onChangeDraft: (text: string) => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly replying: boolean;
  readonly target: FridayComposerTarget;
  readonly onSelectTarget: (target: FridayComposerTarget) => void;
  readonly onSend: () => void;
  readonly onStop: () => void;
  readonly onOpenVoice: () => void;
}) {
  const gt = useGT();
  const composerChrome = useComposerChrome();
  const bottomInset = useComposerBottomInset();
  const keyboardHeight = useKeyboardState((state) => state.height);
  const bodyRole = useScaledTextRole("body");
  const compact = useCompactComposerEditor(bodyRole, props.draft, true);

  const editorTextStyle = useMemo(
    () => ({
      ...bodyRole,
      color: FRIDAY_ISLAND_COLORS.inkPrimary,
    }),
    [bodyRole],
  );

  const { onOpenVoice } = props;
  const swipeUpToVoice = useMemo(
    () =>
      // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
      Gesture.Pan()
        .activeOffsetY(-24)
        .failOffsetX([-20, 20])
        .onEnd((event) => {
          "worklet";
          if (event.translationY < -36 || event.velocityY < -450) {
            runOnJS(openVoice)(onOpenVoice);
          }
        }),
    [onOpenVoice],
  );

  const hasDraft = props.draft.trim().length > 0;
  const placeholder =
    props.target === "friday"
      ? gt("Ask Friday")
      : props.target === "casual"
        ? gt("Send to Casual on Mac")
        : gt("Send to Complex on Mac");

  const handlePressSend = () => {
    if (!hasDraft) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    props.onSend();
  };

  return (
    <GestureDetector gesture={swipeUpToVoice}>
      <View
        style={{
          paddingHorizontal: FRIDAY_ISLAND_SPACE.md,
          paddingTop: 6,
          paddingBottom:
            (keyboardHeight > 0 ? keyboardHeight : bottomInset) + COMPOSER_BOTTOM_GUTTER,
          gap: 8,
        }}
      >
        <View className="items-center">
          <DrawerHorizontalScrollGuard>
            <View testID="friday-composer-target-switch" style={{ width: 264 }}>
              <SegmentedControl<FridayComposerTarget>
                size="compact"
                options={[
                  { value: "friday", label: gt("Friday") },
                  {
                    value: "casual",
                    label: gt("Casual", { $context: "agent mode for quick, small jobs" }),
                  },
                  {
                    value: "complex",
                    label: gt("Complex", { $context: "agent mode for big, long jobs" }),
                  },
                ]}
                selected={props.target}
                onSelect={(next) => {
                  void Haptics.selectionAsync();
                  props.onSelectTarget(next);
                }}
              />
            </View>
          </DrawerHorizontalScrollGuard>
        </View>

        <ComposerSurface
          style={{
            borderRadius: FRIDAY_ISLAND_RADIUS.composer,
            borderCurve: "continuous",
            paddingHorizontal: 8,
            paddingVertical: Math.max(composerChrome.paddingVertical, 4),
            backgroundColor: FRIDAY_ISLAND_COLORS.glassProminent,
            borderWidth: props.replying ? 1.2 : StyleSheet.hairlineWidth,
            borderColor: props.replying
              ? FRIDAY_ISLAND_COLORS.hairlineStrong
              : FRIDAY_ISLAND_COLORS.hairline,
          }}
        >
          <Animated.View
            onLayout={compact.onRowLayout}
            style={[compact.containerStyle, { justifyContent: "flex-end" }]}
          >
            <Animated.View style={compact.editorStyle}>
              <NativeComposerEditor
                {...compact.editorProps}
                value={props.draft}
                onChangeText={props.onChangeDraft}
                placeholder={placeholder}
                textStyle={editorTextStyle}
                onFocus={() => props.onFocusChange?.(true)}
                onBlur={() => props.onFocusChange?.(false)}
                onSubmit={handlePressSend}
              />
            </Animated.View>

            <View className="flex-row items-center justify-between gap-1">
              <View
                pointerEvents="none"
                onLayout={compact.onEditorLayout}
                style={{ flex: 1, height: 36, marginLeft: 6 }}
              />

              <View className="flex-row items-center gap-1.5">
                {props.replying && props.target === "friday" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Stop")}
                    onPress={props.onStop}
                    style={({ pressed }) => ({
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: FRIDAY_ISLAND_COLORS.mint,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <SymbolView
                      name="stop.fill"
                      size={12}
                      tintColor={FRIDAY_ISLAND_COLORS.onMint}
                    />
                  </Pressable>
                ) : !hasDraft && props.target === "friday" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Talk")}
                    onPress={() => openVoice(onOpenVoice)}
                    style={({ pressed }) => ({
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: FRIDAY_ISLAND_COLORS.mint,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <SymbolView name="mic" size={16} tintColor={FRIDAY_ISLAND_COLORS.onMint} />
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Send")}
                    disabled={!hasDraft}
                    onPress={handlePressSend}
                    style={({ pressed }) => ({
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: hasDraft
                        ? FRIDAY_ISLAND_COLORS.mint
                        : FRIDAY_ISLAND_COLORS.surfaceSubtle,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: pressed && hasDraft ? 0.78 : 1,
                    })}
                  >
                    <SymbolView
                      name="arrow.up"
                      size={16}
                      tintColor={
                        hasDraft ? FRIDAY_ISLAND_COLORS.onMint : FRIDAY_ISLAND_COLORS.inkMuted
                      }
                    />
                  </Pressable>
                )}
              </View>
            </View>
          </Animated.View>
        </ComposerSurface>
      </View>
    </GestureDetector>
  );
}
