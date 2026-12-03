import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/projects/$projectKey")({
  beforeLoad: async ({ params }) => {
    throw redirect({
      to: "/settings/integrations",
      search: { project: params.projectKey, machine: undefined },
      replace: true,
    });
  },
});
