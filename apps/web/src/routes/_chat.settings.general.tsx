import { createFileRoute } from "@tanstack/react-router";

import {
  ChatSettingsPanel,
  DiffsSettingsPanel,
  GeneralSettingsPanel,
} from "../components/settings/SettingsPanels";
import { SnapShotSettings } from "../components/settings/SnapShotSettings";
import { VoiceSettingsPanel } from "../components/settings/VoiceSettingsPanel";
import { SettingsPageContainer } from "../components/settings/settingsLayout";

function SettingsGeneralRoute() {
  return (
    <SettingsPageContainer>
      <GeneralSettingsPanel />
      <ChatSettingsPanel />
      <DiffsSettingsPanel />
      <VoiceSettingsPanel />
      <SnapShotSettings />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/general")({
  component: SettingsGeneralRoute,
});
