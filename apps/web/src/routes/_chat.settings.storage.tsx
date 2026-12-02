import { createFileRoute } from "@tanstack/react-router";

import { ArchivedThreadsPanel } from "../components/settings/ArchivedThreadsPanel";
import { MaintenanceSettingsPanel } from "../components/settings/SettingsPanels";
import { WorktreesSettingsPanel } from "../components/settings/WorktreesSettings";
import { SettingsPageContainer } from "../components/settings/settingsLayout";

function SettingsStorageRoute() {
  return (
    <SettingsPageContainer>
      <WorktreesSettingsPanel />
      <MaintenanceSettingsPanel />
      <ArchivedThreadsPanel />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/storage")({
  component: SettingsStorageRoute,
});
