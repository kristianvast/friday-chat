import { createFileRoute } from "@tanstack/react-router";

import {
  ChatSettingsPanel,
  DiffsSettingsPanel,
  GeneralSettingsPanel,
} from "../components/settings/SettingsPanels";
import { VoiceSettingsPanel } from "../components/settings/VoiceSettingsPanel";
import { SettingsPageContainer } from "../components/settings/settingsLayout";

function SettingsGeneralRoute() {
  return (
    <SettingsPageContainer>
      <GeneralSettingsPanel />
      <ChatSettingsPanel />
      <DiffsSettingsPanel />
      <VoiceSettingsPanel />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/general")({
  component: SettingsGeneralRoute,
});
