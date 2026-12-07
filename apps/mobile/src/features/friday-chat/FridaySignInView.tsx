import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { fridayCloudAccount, useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import { FridayEyeCapsule } from "./FridayEyeCapsule";
import { FridayLivingBackdrop } from "./FridayLivingBackdrop";
import {
  dotoTextStyle,
  FRIDAY_ISLAND_RADIUS,
  FRIDAY_ISLAND_SPACE,
  useFridayDotoFont,
  useFridayIslandColors,
} from "./fridayIslandTheme";

export function FridaySignInView() {
  const gt = useGT();
  const colors = useFridayIslandColors();
  const insets = useSafeAreaInsets();
  const account = useFridayCloudAccount();
  const dotoLoaded = useFridayDotoFont();

  return (
    <View className="flex-1" style={{ backgroundColor: colors.background }}>
      <FridayLivingBackdrop />

      <View
        className="flex-1 justify-between"
        style={{
          paddingHorizontal: FRIDAY_ISLAND_SPACE.xl,
          paddingTop: insets.top + FRIDAY_ISLAND_SPACE.xl,
          paddingBottom: Math.max(insets.bottom, FRIDAY_ISLAND_SPACE.lg) + FRIDAY_ISLAND_SPACE.lg,
        }}
      >
        <View className="flex-1 items-center justify-center" style={{ gap: 20 }}>
          <FridayEyeCapsule
            width={96}
            height={60}
            paddingHorizontal={16}
            paddingVertical={10}
            glow
          />

          <Text
            style={[
              dotoTextStyle(dotoLoaded, 36, "800"),
              { color: colors.inkPrimary, textAlign: "center" },
            ]}
          >
            {gt("Friday")}
          </Text>

          <Text
            style={{
              color: colors.inkSecondary,
              fontSize: 16,
              lineHeight: 22,
              textAlign: "center",
            }}
          >
            {gt("Your Mac's memory, on your phone.")}
          </Text>
        </View>

        <View style={{ gap: FRIDAY_ISLAND_SPACE.md }}>
          {account.failure ? (
            <Text
              style={{
                color: colors.danger,
                fontSize: 13,
                lineHeight: 18,
                textAlign: "center",
              }}
            >
              {account.failure}
            </Text>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Sign in")}
            disabled={account.signingIn}
            onPress={() => {
              void fridayCloudAccount.signIn();
            }}
            style={({ pressed }) => ({
              minHeight: 50,
              borderRadius: FRIDAY_ISLAND_RADIUS.card - 2,
              borderCurve: "continuous",
              backgroundColor: colors.accent,
              alignItems: "center",
              justifyContent: "center",
              flexDirection: "row",
              gap: FRIDAY_ISLAND_SPACE.sm,
              opacity: account.signingIn ? 0.7 : pressed ? 0.85 : 1,
            })}
          >
            {account.signingIn ? (
              <AppActivityIndicator size="small" color={colors.onAccent} />
            ) : null}
            <Text
              style={{
                color: colors.onAccent,
                fontSize: 17,
                fontWeight: "700",
              }}
            >
              {account.signingIn ? gt("Signing in…") : gt("Sign in")}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
