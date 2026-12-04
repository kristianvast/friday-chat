import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/projects/$projectKey")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/settings/integrations",
      search: { project: params.projectKey, machine: undefined },
      replace: true,
    });
  },
});
