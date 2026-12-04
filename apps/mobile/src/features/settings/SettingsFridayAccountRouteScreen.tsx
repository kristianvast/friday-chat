import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { FridayMark } from "../../components/FridayMark";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { fridayCloudAccount, useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

export function SettingsFridayAccountRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const account = useFridayCloudAccount();

  return (
    <View className="flex-1 bg-screen">
      <SettingsScreen title={gt("Friday Cloud")}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          className="flex-1 bg-screen"
          contentContainerClassName="gap-5 px-5 pt-4 pb-10"
        >
          <View className="items-center gap-3 py-4">
            <FridayMark size={56} />
            <Text className="text-xl font-t3-bold text-foreground">
              {account.signedIn ? gt("Signed in to Friday Cloud") : gt("Friday Cloud")}
            </Text>
            <Text className="text-center text-sm text-foreground-muted">
              {account.signedIn
                ? (account.email ?? gt("Connected to Friday Cloud"))
                : gt("Sign in to use Friday chat, voice mode, your Mac's memory, and the relay.")}
            </Text>
          </View>

          {account.waitlisted ? (
            <Notice icon="clock" message={gt("Your account is on the Friday Cloud waitlist.")} />
          ) : null}

          {account.failure ? (
            <Notice tone="danger" icon="exclamationmark.triangle" message={account.failure} />
          ) : null}

          {account.signedIn ? (
            <SettingsSection>
              <ListRowLayout
                icon="person.crop.circle"
                label={gt("Account")}
                detail={account.email ?? gt("Signed in")}
              />
              <ListRowLayout
                icon="cloud"
                label={gt("Gateway")}
                detail={account.gatewayURL.replace(/^https?:\/\//, "")}
              />
            </SettingsSection>
          ) : null}

          <View className="gap-3">
            {account.signedIn ? (
              <Button
                label={gt("Sign out")}
                tone="danger"
                fullWidth
                onPress={() => {
                  void fridayCloudAccount.signOut();
                }}
              />
            ) : (
              <Button
                label={account.signingIn ? gt("Signing in…") : gt("Sign in to Friday Cloud")}
                tone="primary"
                fullWidth
                loading={account.signingIn}
                onPress={() => {
                  void fridayCloudAccount.signIn();
                }}
              />
            )}
          </View>

          {account.signedIn ? (
            <SettingsSection title={gt("Friday")}>
              <ListRow
                icon="bubble.left.and.bubble.right"
                label={gt("Friday Chat")}
                onPress={() => {
                  (navigation as unknown as { navigate: (name: string) => void }).navigate(
                    "FridayChat",
                  );
                }}
              />
              <ListRow
                icon="mic"
                label={gt("Voice Mode")}
                onPress={() => {
                  (navigation as unknown as { navigate: (name: string) => void }).navigate(
                    "FridayVoice",
                  );
                }}
              />
              <ListRow
                icon="brain"
                label={gt("Context")}
                onPress={() => {
                  (navigation as unknown as { navigate: (name: string) => void }).navigate(
                    "FridayContext",
                  );
                }}
              />
            </SettingsSection>
          ) : null}
        </ScrollView>
      </SettingsScreen>
    </View>
  );
}
