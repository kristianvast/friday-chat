import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { cn } from "../../../../lib/cn";
import { setFacePreferences, useFacePreferences } from "../../../friday-chat/facePreferences";
import {
  EYE_AVATARS,
  EYE_COLOR_NAMES,
  EYE_COLORS,
  FACE_MOODS,
  type EyeAvatar,
  type EyeColor,
  type FaceMood,
  type Rgb,
} from "../../../friday-chat/facePreferencesModel";
import { FridayEyeCapsule } from "../../../friday-chat/FridayEyeCapsule";
import { useFridayIslandColors } from "../../../friday-chat/fridayIslandTheme";
import { SettingsSection } from "../../components/SettingsSection";
import { AppearancePreviewSeparator } from "../components/AppearancePreviews";

const AVATAR_LABELS: Readonly<Record<EyeAvatar, string>> = {
  classic: msg("Classic", { $context: "Friday eye avatar style" }),
  glow: msg("Glow", { $context: "Friday eye avatar style" }),
  sparkle: msg("Sparkle", { $context: "Friday eye avatar style" }),
  pixel: msg("Pixel", { $context: "Friday eye avatar style" }),
  beads: msg("Beads", { $context: "Friday eye avatar style" }),
};

const COLOR_LABELS: Readonly<Record<EyeColor, string>> = {
  white: msg("White", { $context: "Friday eye color name" }),
  mint: msg("Mint", { $context: "Friday eye color name" }),
  sky: msg("Sky", { $context: "Friday eye color name" }),
  lavender: msg("Lavender", { $context: "Friday eye color name" }),
  pink: msg("Pink", { $context: "Friday eye color name" }),
  amber: msg("Amber", { $context: "Friday eye color name" }),
};

const MOOD_LABELS: Readonly<Record<FaceMood, string>> = {
  happy: msg("Happy", { $context: "Friday face mood" }),
  playful: msg("Playful", { $context: "Friday face mood" }),
  calm: msg("Calm", { $context: "Friday face mood" }),
  sassy: msg("Sassy", { $context: "Friday face mood" }),
};

const rgbCss = ([r, g, b]: Rgb): string =>
  `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;

function PickerPill(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.selected }}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => undefined);
        props.onPress();
      }}
      className={cn(
        "min-h-9 items-center justify-center rounded-full border px-3.5 py-2 active:opacity-75",
        props.selected ? "border-primary bg-primary" : "border-border bg-subtle",
      )}
    >
      <Text
        className={
          props.selected
            ? "text-sm font-t3-bold text-primary-foreground"
            : "text-sm font-t3-medium text-foreground"
        }
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

export function FridayAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const preferences = useFacePreferences();
  const islandColors = useFridayIslandColors();

  return (
    <SettingsSection title={gt("Friday")}>
      <View className="items-center justify-center px-4 py-5">
        <FridayEyeCapsule width={96} height={60} paddingHorizontal={14} paddingVertical={8} glow />
      </View>

      <AppearancePreviewSeparator />

      <View className="gap-3 p-4">
        <Text className="text-base font-t3-medium text-foreground">{gt("Eyes")}</Text>
        <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-2">
          {EYE_AVATARS.map((avatar) => (
            <PickerPill
              key={avatar}
              label={m(AVATAR_LABELS[avatar])}
              selected={preferences.avatar === avatar}
              onPress={() => setFacePreferences({ avatar })}
            />
          ))}
        </View>
      </View>

      <AppearancePreviewSeparator />

      <View className="gap-3 p-4">
        <View className="flex-row items-center justify-between">
          <Text className="text-base font-t3-medium text-foreground">{gt("Color")}</Text>
          <Text className="text-sm text-foreground-muted">
            {m(COLOR_LABELS[preferences.color])}
          </Text>
        </View>
        <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-y-3">
          {EYE_COLOR_NAMES.map((colorName) => {
            const selected = preferences.color === colorName;
            const label = m(COLOR_LABELS[colorName]);
            return (
              <Pressable
                key={colorName}
                accessibilityRole="radio"
                accessibilityLabel={label}
                accessibilityState={{ checked: selected }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setFacePreferences({ color: colorName });
                }}
                className="basis-1/3 items-center gap-1.5 py-1 active:opacity-75"
              >
                <View
                  className={cn(
                    "size-10 items-center justify-center rounded-full border-2",
                    selected ? "border-primary" : "border-transparent",
                  )}
                >
                  <View
                    className="size-8 items-center justify-center rounded-full border border-border"
                    style={{ backgroundColor: rgbCss(EYE_COLORS[colorName].eye) }}
                  >
                    {selected ? (
                      <SymbolView
                        name="checkmark"
                        size={14}
                        tintColor={islandColors.eyeInk}
                        weight="bold"
                      />
                    ) : null}
                  </View>
                </View>
                <Text
                  className={
                    selected
                      ? "text-xs font-t3-bold text-foreground"
                      : "text-xs text-foreground-muted"
                  }
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <AppearancePreviewSeparator />

      <View className="gap-3 p-4">
        <Text className="text-base font-t3-medium text-foreground">{gt("Mood")}</Text>
        <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-2">
          {FACE_MOODS.map((mood) => (
            <PickerPill
              key={mood}
              label={m(MOOD_LABELS[mood])}
              selected={preferences.mood === mood}
              onPress={() => setFacePreferences({ mood })}
            />
          ))}
        </View>
      </View>
    </SettingsSection>
  );
}
