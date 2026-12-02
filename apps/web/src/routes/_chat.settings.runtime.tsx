import { createFileRoute } from "@tanstack/react-router";

import { LabsSettingsPanel } from "../components/settings/LabsSettingsPanel";
import { ScheduledTasksSettings } from "../components/settings/ScheduledTasksSettings";
import { ThreadsSettingsPanel } from "../components/settings/SettingsPanels";
import { ComputerUsePanel } from "../components/settings/friday/ComputerUsePanel";
import { validateScheduledTasksSearch } from "../components/settings/scheduledTasksSettings.logic";
import { SettingsPageContainer } from "../components/settings/settingsLayout";

function SettingsRuntimeRoute() {
  const target = Route.useSearch();
  return (
    <SettingsPageContainer>
      <ThreadsSettingsPanel />
      <ComputerUsePanel />
      <ScheduledTasksSettings {...target} />
      <LabsSettingsPanel />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/runtime")({
  validateSearch: validateScheduledTasksSearch,
  component: SettingsRuntimeRoute,
});
