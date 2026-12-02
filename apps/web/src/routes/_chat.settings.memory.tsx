import { createFileRoute } from "@tanstack/react-router";

import { MemoryWorkspacePanel } from "../components/settings/friday/MemoryWorkspacePanel";

function SettingsMemoryRoute() {
  return <MemoryWorkspacePanel />;
}

export const Route = createFileRoute("/_chat/settings/memory")({
  component: SettingsMemoryRoute,
});
