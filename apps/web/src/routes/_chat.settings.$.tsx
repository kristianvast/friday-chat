import { createFileRoute, redirect } from "@tanstack/react-router";

import { movedSettingsPath } from "../components/settings/settingsSearch";

export const Route = createFileRoute("/_chat/settings/$")({
  beforeLoad: ({ location }) => {
    const moved = movedSettingsPath(location.pathname, location.hash);
    throw redirect({
      to: moved ?? "/settings/general",
      search: true,
      hash: true,
      replace: true,
    });
  },
});
