import { createFileRoute } from "@tanstack/react-router";

import { BrowserSettingsPanel } from "../components/settings/IntegrationsSettings";
import { ProjectsSettings } from "../components/settings/ProjectsSettings";
import { SecretsSettingsPanel } from "../components/settings/SecretsSettings";
import { SourceControlSettingsPanel } from "../components/settings/SourceControlSettings";
import { SettingsPageContainer } from "../components/settings/settingsLayout";
import { useHasSecretProvidersEnvironment } from "../components/settings/useAvailableSettingsSearchItems";

function SettingsIntegrationsRoute() {
  const hasSecretProviders = useHasSecretProvidersEnvironment();
  return (
    <SettingsPageContainer>
      <SourceControlSettingsPanel />
      <BrowserSettingsPanel />
      <ProjectsSettings />
      {hasSecretProviders ? <SecretsSettingsPanel /> : null}
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/integrations")({
  component: SettingsIntegrationsRoute,
});
