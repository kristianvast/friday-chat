import { createFileRoute } from "@tanstack/react-router";

import { ToolsManagerPanel } from "../components/settings/friday/ToolsManagerPanel";

function SettingsToolsRoute() {
  return <ToolsManagerPanel />;
}

export const Route = createFileRoute("/_chat/settings/tools")({
  component: SettingsToolsRoute,
});
