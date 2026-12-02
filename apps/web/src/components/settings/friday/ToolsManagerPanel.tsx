import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  BlocksIcon,
  FolderOpenIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  WrenchIcon,
} from "lucide-react";
import { useState } from "react";

import { fridayApi } from "../../../lib/fridayApi";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Spinner } from "../../ui/spinner";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settingsLayout";
import { asyncResultError, FridayErrorRow, FridayLoadingRow, useFridayRead } from "./fridayShared";
import { McpServersTab } from "./McpServersTab";
import { ExtensionsListTab, SkillsListTab } from "./ToolsCatalogLists";

type ToolsTab = "mcp" | "skills" | "extensions";

export function ToolsManagerPanel() {
  const gt = useGT();
  const [tab, setTab] = useState<ToolsTab>("mcp");
  const [projectDraft, setProjectDraft] = useState("");
  const [projectCwd, setProjectCwd] = useState("");
  const [showAddMcp, setShowAddMcp] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [overviewResult, refresh] = useFridayRead(projectCwd, () =>
    fridayApi.getToolsOverview(projectCwd.trim() || undefined),
  );
  const overview = AsyncResult.isSuccess(overviewResult) ? overviewResult.value : null;
  const loading = overviewResult.waiting || AsyncResult.isInitial(overviewResult);
  const error = asyncResultError(overviewResult, gt("Could not load tools overview."));

  const browseProject = async () => {
    const picked = await window.desktopBridge?.pickFolder();
    if (picked) {
      setProjectDraft(picked);
      setProjectCwd(picked);
    }
  };

  const query = searchQuery.trim().toLowerCase();
  const skills = overview?.skills ?? [];
  const filteredSkills = !query
    ? skills
    : skills.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.source.toLowerCase().includes(query) ||
          item.path.toLowerCase().includes(query),
      );

  const extensions = overview?.extensions ?? [];
  const filteredExtensions = !query
    ? extensions
    : extensions.filter(
        (item) =>
          item.name.toLowerCase().includes(query) || item.path.toLowerCase().includes(query),
      );

  return (
    <SettingsPageContainer>
      <SettingsSection
        title={gt("Project Scope")}
        icon={<FolderOpenIcon className="size-4 text-muted-foreground" aria-hidden />}
      >
        <SettingsRow
          title={gt("Project folder")}
          description={gt(
            "Optional absolute path to inspect and manage project-scoped .mcp.json servers and skills.",
          )}
        >
          <div className="mt-2.5 mb-2 flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              size="compact"
              font="mono"
              value={projectDraft}
              placeholder={gt("/path/to/project (optional)")}
              onChange={(event) => setProjectDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") setProjectCwd(projectDraft.trim());
              }}
              className="sm:flex-1"
              aria-label={gt("Project folder path")}
            />
            <div className="flex shrink-0 items-center gap-1.5">
              {typeof window !== "undefined" && window.desktopBridge ? (
                <Button size="compact" variant="outline" onClick={() => void browseProject()}>
                  <FolderOpenIcon className="size-3.5" aria-hidden />
                  <T>Browse</T>
                </Button>
              ) : null}
              <Button
                size="compact"
                variant="outline"
                onClick={() => setProjectCwd(projectDraft.trim())}
              >
                <T>Apply</T>
              </Button>
              {projectCwd ? (
                <Button
                  size="compact"
                  variant="ghost"
                  onClick={() => {
                    setProjectDraft("");
                    setProjectCwd("");
                  }}
                >
                  <T>Clear</T>
                </Button>
              ) : null}
            </div>
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title={gt("Tools, Skills & Extensions")}
        icon={<BlocksIcon className="size-4 text-muted-foreground" aria-hidden />}
        headerAction={
          <div className="flex flex-wrap items-center gap-2">
            {tab === "mcp" ? (
              <Button size="xs" variant="outline" onClick={() => setShowAddMcp((prev) => !prev)}>
                <PlusIcon className="size-3" aria-hidden />
                {showAddMcp ? <T>Close form</T> : <T>Add MCP Server</T>}
              </Button>
            ) : null}
            <Button size="xs" variant="ghost" disabled={loading} onClick={refresh}>
              {loading ? <Spinner size="xs" /> : <RefreshCwIcon className="size-3" aria-hidden />}
              <T>Refresh</T>
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2.5 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
          <ToggleGroup
            aria-label={gt("Tools category")}
            variant="segmented"
            value={[tab]}
            onValueChange={(next) => {
              const selected = next[0];
              if (selected === "mcp" || selected === "skills" || selected === "extensions") {
                setTab(selected);
              }
            }}
          >
            <Toggle value="mcp">
              <PlugIcon className="size-3.5" aria-hidden />
              <span>
                <T>MCP Servers</T>
              </span>
              <span className="text-2xs opacity-70 tabular-nums">
                {overview?.mcpServers.length ?? 0}
              </span>
            </Toggle>
            <Toggle value="skills">
              <WrenchIcon className="size-3.5" aria-hidden />
              <span>
                <T>Skills</T>
              </span>
              <span className="text-2xs opacity-70 tabular-nums">
                {overview?.skills.length ?? 0}
              </span>
            </Toggle>
            <Toggle value="extensions">
              <BlocksIcon className="size-3.5" aria-hidden />
              <span>
                <T>Extensions</T>
              </span>
              <span className="text-2xs opacity-70 tabular-nums">
                {overview?.extensions.length ?? 0}
              </span>
            </Toggle>
          </ToggleGroup>

          {tab !== "mcp" ? (
            <InputGroup className="w-full sm:w-64">
              <InputGroupAddon align="inline-start">
                <SearchIcon className="size-3.5" aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                size="compact"
                value={searchQuery}
                placeholder={tab === "skills" ? gt("Filter skills...") : gt("Filter extensions...")}
                onChange={(event) => setSearchQuery(event.target.value)}
                aria-label={gt("Filter items")}
              />
            </InputGroup>
          ) : null}
        </div>

        {loading && !overview ? (
          <FridayLoadingRow label={gt("Scanning MCP servers, skills, and extensions...")} />
        ) : error && !overview ? (
          <FridayErrorRow message={error} onRetry={refresh} />
        ) : tab === "mcp" ? (
          <McpServersTab
            servers={overview?.mcpServers ?? []}
            projectCwd={projectCwd}
            showAdd={showAddMcp}
            onCloseAdd={() => setShowAddMcp(false)}
            onChanged={refresh}
          />
        ) : tab === "skills" ? (
          <SkillsListTab skills={filteredSkills} filtered={query.length > 0} />
        ) : (
          <ExtensionsListTab extensions={filteredExtensions} filtered={query.length > 0} />
        )}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
