import { createFileRoute } from "@tanstack/react-router";

import { ToolsManagerPanel } from "../components/settings/friday/ToolsManagerPanel";

export const Route = createFileRoute("/_chat/settings/tools")({
  component: ToolsManagerPanel,
});
