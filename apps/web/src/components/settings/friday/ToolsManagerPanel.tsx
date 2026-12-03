import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  BlocksIcon,
  FolderOpenIcon,
  PackageIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  WrenchIcon,
} from "lucide-react";
import { useState } from "react";

import type { FridayAgent } from "../../../lib/fridayApi";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Spinner } from "../../ui/spinner";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settingsLayout";
import { AddonsListTab } from "./AddonsListTab";
import { asyncResultError, FridayErrorRow, FridayLoadingRow, useFridayRead } from "./fridayShared";
import { FRIDAY_TOOLS_API, FridayToolsApiContext } from "./fridayToolsApiContext";
import { McpServersTab } from "./McpServersTab";
import { PiPackagesTab } from "./PiPackagesTab";
import { SkillsListTab } from "./ToolsCatalogLists";

type AddonsTab = "addons" | "packages" | "skills" | "mcp";

export function ToolsManagerPanel() {
  const gt = useGT();
  const [agent, setAgent] = useState<FridayAgent>("complex");
  const [tab, setTab] = useState<AddonsTab>("addons");
  const [projectDraft, setProjectDraft] = useState("");
  const [projectCwd, setProjectCwd] = useState("");
  const [showAddMcp, setShowAddMcp] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [overviewResult, refresh] = useFridayRead(`${agent}:${projectCwd}`, () =>
    FRIDAY_TOOLS_API[agent].getToolsOverview(projectCwd.trim() || undefined),
  );
  const agentLabels = {
    casual: gt("Casual", { $context: "agent mode for quick, small jobs" }),
    complex: gt("Complex", { $context: "agent mode for big, long jobs" }),
  };
  const overview = AsyncResult.isSuccess(overviewResult) ? overviewResult.value : null;
  const loading = overviewResult.waiting || AsyncResult.isInitial(overviewResult);
  const error = asyncResultError(overviewResult, gt("Could not load add-ons overview."));

  const browseProject = async () => {
    const picked = await window.desktopBridge?.pickFolder();
    if (picked) {
      setProjectDraft(picked);
      setProjectCwd(picked);
    }
  };

  const query = searchQuery.trim().toLowerCase();
  const addons = overview?.addons ?? [];
  const filteredAddons = !query
    ? addons
    : addons.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.id.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query),
      );

  const piPackages = overview?.piPackages ?? [];
  const filteredPackages = !query
    ? piPackages
    : piPackages.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.source.toLowerCase().includes(query) ||
          (item.description?.toLowerCase().includes(query) ?? false),
      );

  const extensions = overview?.extensions ?? [];
  const filteredExtensions = !query
    ? extensions
    : extensions.filter(
        (item) =>
          item.name.toLowerCase().includes(query) || item.path.toLowerCase().includes(query),
      );

  const skills = overview?.skills ?? [];
  const filteredSkills = !query
    ? skills
    : skills.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.source.toLowerCase().includes(query) ||
          item.path.toLowerCase().includes(query),
      );

  const filterPlaceholder =
    tab === "addons"
      ? gt("Filter add-ons...")
      : tab === "packages"
        ? gt("Filter installed packages...")
        : gt("Filter skills...");

  return (
    <SettingsPageContainer>
      <SettingsSection
        title={gt("Add-ons & Plugins")}
        icon={<BlocksIcon className="size-4 text-muted-foreground" aria-hidden />}
        headerAction={
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              aria-label={gt("Agent")}
              value={[agent]}
              onValueChange={(next) => {
                if (next[0] === "casual" || next[0] === "complex") setAgent(next[0]);
              }}
            >
              <Toggle value="casual">{agentLabels.casual}</Toggle>
              <Toggle value="complex">{agentLabels.complex}</Toggle>
            </ToggleGroup>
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
            aria-label={gt("Add-ons category")}
            variant="segmented"
            value={[tab]}
            onValueChange={(next) => {
              const selected = next[0];
              if (
                selected === "addons" ||
                selected === "packages" ||
                selected === "skills" ||
                selected === "mcp"
              ) {
                setTab(selected);
              }
            }}
          >
            <Toggle value="addons">
              <SlidersHorizontalIcon className="size-3.5" aria-hidden />
              <span>
                <T>Add-ons</T>
              </span>
              <span className="text-2xs opacity-70 tabular-nums">{addons.length}</span>
            </Toggle>
            <Toggle value="packages">
              <PackageIcon className="size-3.5" aria-hidden />
              <span>
                <T>Packages</T>
              </span>
              <span className="text-2xs opacity-70 tabular-nums">
                {piPackages.length + extensions.length}
              </span>
            </Toggle>
            <Toggle value="skills">
              <WrenchIcon className="size-3.5" aria-hidden />
              <span>
                <T>Skills</T>
              </span>
              <span className="text-2xs opacity-70 tabular-nums">{skills.length}</span>
            </Toggle>
            <Toggle value="mcp">
              <PlugIcon className="size-3.5" aria-hidden />
              <span>
                <T>MCP</T>
              </span>
              <span className="text-2xs opacity-70 tabular-nums">
                {overview?.mcpServers.length ?? 0}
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
                placeholder={filterPlaceholder}
                onChange={(event) => setSearchQuery(event.target.value)}
                aria-label={gt("Filter items")}
              />
            </InputGroup>
          ) : null}
        </div>

        <FridayToolsApiContext value={FRIDAY_TOOLS_API[agent]}>
          {loading && !overview ? (
            <FridayLoadingRow
              label={gt("Scanning add-ons, packages, skills, and MCP servers...")}
            />
          ) : error && !overview ? (
            <FridayErrorRow message={error} onRetry={refresh} />
          ) : tab === "addons" ? (
            <AddonsListTab
              addons={filteredAddons}
              configState={overview?.configState ?? null}
              filtered={query.length > 0}
              onChanged={refresh}
            />
          ) : tab === "packages" ? (
            <PiPackagesTab
              packages={filteredPackages}
              extensions={filteredExtensions}
              settingsReadOnly={overview?.configState.agentSettingsReadOnly ?? false}
              filtered={query.length > 0}
              onChanged={refresh}
            />
          ) : tab === "skills" ? (
            <SkillsListTab
              skills={filteredSkills}
              filtered={query.length > 0}
              onChanged={refresh}
            />
          ) : (
            <McpServersTab
              servers={overview?.mcpServers ?? []}
              otherAgentLabel={agentLabels[agent === "casual" ? "complex" : "casual"]}
              projectCwd={projectCwd}
              showAdd={showAddMcp}
              onCloseAdd={() => setShowAddMcp(false)}
              onChanged={refresh}
            />
          )}
        </FridayToolsApiContext>
      </SettingsSection>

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
    </SettingsPageContainer>
  );
}
