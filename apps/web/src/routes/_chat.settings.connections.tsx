import { createFileRoute } from "@tanstack/react-router";

import { ConnectionsSettings } from "../components/settings/ConnectionsSettings";
import { DevicesSettingsPanel } from "../components/settings/IntegrationsSettings";
import { SettingsPageContainer } from "../components/settings/settingsLayout";

function SettingsConnectionsRoute() {
  return (
    <SettingsPageContainer>
      <ConnectionsSettings view="environments" />
      <DevicesSettingsPanel />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/connections")({
  component: SettingsConnectionsRoute,
});
