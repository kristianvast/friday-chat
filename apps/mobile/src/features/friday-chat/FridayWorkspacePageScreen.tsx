import { useGT } from "gt-react-native";
import { Platform, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { IssuesScreen } from "../issues/IssuesScreen";
import { WorkspaceTabsProvider } from "../layout/workspace/WorkspaceTabsContext";
import { PullRequestsScreen } from "../pull-requests/PullRequestsScreen";
import { WorkflowsScreen } from "../workflows/WorkflowsScreen";

type StandaloneWorkspacePageTab = "pullRequests" | "issues" | "workflows";

function StandaloneWorkspacePage(props: {
  readonly tab: StandaloneWorkspacePageTab;
  readonly title: string;
}) {
  return (
    <WorkspaceTabsProvider initialTab={props.tab}>
      <View className="flex-1 bg-screen">
        {Platform.OS === "android" ? <AppBar title={props.title} /> : null}
        {props.tab === "pullRequests" ? (
          <PullRequestsScreen />
        ) : props.tab === "issues" ? (
          <IssuesScreen />
        ) : (
          <WorkflowsScreen />
        )}
      </View>
    </WorkspaceTabsProvider>
  );
}

export function FridayPullRequestsRouteScreen() {
  const gt = useGT();
  return (
    <StandaloneWorkspacePage
      tab="pullRequests"
      title={gt("PRs", { $context: "navigation tab, pull requests" })}
    />
  );
}

export function FridayIssuesRouteScreen() {
  const gt = useGT();
  return (
    <StandaloneWorkspacePage
      tab="issues"
      title={gt("Issues", { $context: "navigation tab, issues from an issue tracker" })}
    />
  );
}

export function FridayWorkflowsRouteScreen() {
  const gt = useGT();
  return (
    <StandaloneWorkspacePage
      tab="workflows"
      title={gt("Workflows", { $context: "navigation tab, durable workflow runs" })}
    />
  );
}
