import { parseNewThreadLink } from "@t3tools/shared/promptLinksCopy";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { T, useMessages } from "gt-react";
import { useEffect } from "react";
import { NewThreadLinkView } from "../components/promptLinks/NewThreadLinkView";
import { takeNewThreadLinkSettle } from "../components/promptLinks/linkedPrompt";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";

// The query is read raw: the router's own search parsing turns `prompt=123` into a number.
function NewThreadLinkRoute() {
  const search = useLocation({ select: (location) => location.searchStr });
  const resolve = useMessages();
  const parsed = parseNewThreadLink(search, resolve);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link that cannot open lets the next queued link through
  useEffect(() => {
    if (!parsed.ok) takeNewThreadLinkSettle()();
  }, [parsed.ok]);
  if (!parsed.ok) {
    return (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
        <Empty className="flex-1">
          <EmptyHeader className="max-w-md">
            <EmptyTitle>
              <T>Could not open the link</T>
            </EmptyTitle>
            <EmptyDescription>{parsed.error}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </SidebarInset>
    );
  }
  return <NewThreadLinkView key={search} link={parsed.value} />;
}

export const Route = createFileRoute("/_chat/new")({
  component: NewThreadLinkRoute,
});
