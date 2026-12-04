import type {
  FridayAddonEntry,
  FridayAgent,
  FridayMcpServerView,
  FridayPiPackageEntry,
  FridayPiPackageSearchItem,
  FridaySkillEntry,
} from "@t3tools/shared/fridayApi";
import * as Option from "effect/Option";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import {
  createMobileFridayClient,
  fridayLoadFailure,
  fridayToolsOverviewAtom,
} from "../../lib/fridayApi";
import { usePreparedConnection } from "../../state/session";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

type AddonsTab = "addons" | "packages" | "skills" | "mcp";

function isMcpEnabled(server: FridayMcpServerView): boolean {
  return server.config.disabled !== true;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function SettingsAddonsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const environmentId = selectedTargets[0]?.environmentId ?? null;
  const preparedOption = usePreparedConnection(environmentId);
  const prepared = Option.getOrNull(preparedOption);

  const [agent, setAgent] = useState<FridayAgent>("complex");
  const [tab, setTab] = useState<AddonsTab>("addons");
  const overviewAtom = fridayToolsOverviewAtom[agent](environmentId);
  const overviewResult = useAtomValue(overviewAtom);
  const reload = useAtomRefresh(overviewAtom);
  const overview = AsyncResult.getOrElse(overviewResult, () => null);
  const loading = AsyncResult.isInitial(overviewResult);
  const refreshing = overviewResult.waiting && overview !== null;
  const error = fridayLoadFailure(overviewResult, gt("Could not load add-ons."));
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [packageQuery, setPackageQuery] = useState("");
  const [searchResults, setSearchResults] = useState<readonly FridayPiPackageSearchItem[]>([]);
  const [searchingPackages, setSearchingPackages] = useState(false);

  const runMutation = (key: string, fn: () => Promise<unknown>) => {
    if (busyKey !== null) return;
    setBusyKey(key);
    void fn()
      .then(reload)
      .catch((err: unknown) => {
        Dialog.alert(gt("Update failed"), errorMessage(err, gt("Could not save changes.")));
      })
      .finally(() => {
        setBusyKey(null);
      });
  };

  const handleToggleAddon = (addon: FridayAddonEntry, enabled: boolean) => {
    if (!prepared) return;
    const tools = createMobileFridayClient(prepared).tools(agent);
    runMutation(`addon:${addon.id}`, () => tools.toggleAddon({ id: addon.id, enabled }));
  };

  const handleToggleSkill = (skill: FridaySkillEntry, enabled: boolean) => {
    if (!prepared) return;
    const source = skill.source;
    if (source === "plugin") return;
    const tools = createMobileFridayClient(prepared).tools(agent);
    runMutation(`skill:${skill.name}`, () =>
      tools.toggleSkill({
        name: skill.name,
        source,
        path: skill.path,
        enabled,
      }),
    );
  };

  const handleSearchPackages = () => {
    if (!prepared) return;
    setSearchingPackages(true);
    const tools = createMobileFridayClient(prepared).tools(agent);
    void tools
      .searchPiPackages(packageQuery)
      .then(
        (res) => {
          setSearchResults(res.packages);
        },
        (err: unknown) => {
          Dialog.alert(gt("Search failed"), errorMessage(err, gt("Could not search packages.")));
        },
      )
      .finally(() => {
        setSearchingPackages(false);
      });
  };

  const handleInstallPackage = (packageName: string) => {
    if (!prepared) return;
    const tools = createMobileFridayClient(prepared).tools(agent);
    runMutation(`install:${packageName}`, () => tools.installPiPackage({ packageName }));
  };

  const handleRemovePackage = (pkg: FridayPiPackageEntry) => {
    if (!prepared) return;
    const tools = createMobileFridayClient(prepared).tools(agent);
    Dialog.confirm({
      title: gt("Remove package"),
      message: gt("Remove {name} from {agent}?", {
        name: pkg.name,
        agent: agent === "complex" ? gt("Complex") : gt("Casual"),
      }),
      confirmText: gt("Remove"),
      destructive: true,
      onConfirm: () => {
        runMutation(`remove:${pkg.source}`, () => tools.removePiPackage({ source: pkg.source }));
      },
    });
  };

  const handleToggleMcp = (server: FridayMcpServerView, enabled: boolean) => {
    if (!prepared) return;
    const tools = createMobileFridayClient(prepared).tools(agent);
    runMutation(`mcp:${server.name}`, () =>
      tools.toggleMcpServer({ scope: server.scope, name: server.name, enabled }),
    );
  };

  const handleShareMcp = (server: FridayMcpServerView, shared: boolean) => {
    if (!prepared) return;
    const tools = createMobileFridayClient(prepared).tools(agent);
    runMutation(`share:${server.name}`, () => tools.shareMcpServer({ name: server.name, shared }));
  };

  const handleDeleteMcp = (server: FridayMcpServerView) => {
    if (!prepared) return;
    const tools = createMobileFridayClient(prepared).tools(agent);
    Dialog.confirm({
      title: gt("Remove MCP server"),
      message: gt("Remove {name}?", { name: server.name }),
      confirmText: gt("Remove"),
      destructive: true,
      onConfirm: () => {
        runMutation(`delete-mcp:${server.name}`, () =>
          tools.deleteMcpServer({ scope: server.scope, name: server.name }),
        );
      },
    });
  };

  const otherAgentLabel = agent === "complex" ? gt("Casual") : gt("Complex");
  const omoAddons = overview?.addons.filter((a) => a.group === "omo") ?? [];
  const engineAddons = overview?.addons.filter((a) => a.group === "engine") ?? [];

  return (
    <SettingsScreen title={gt("Add-ons")} menus={[environmentMenu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} />}
      >
        {!prepared ? (
          <EmptyState
            variant="plain"
            title={gt("No connected environment")}
            detail={gt("Connect to a Friday Agents Chat server to manage add-ons.")}
          />
        ) : (
          <>
            <View className="gap-3">
              <View testID="addons-agent-switch">
                <SegmentedControl<FridayAgent>
                  size="compact"
                  options={[
                    { value: "complex", label: gt("Complex") },
                    { value: "casual", label: gt("Casual") },
                  ]}
                  selected={agent}
                  onSelect={setAgent}
                />
              </View>
              <SegmentedControl<AddonsTab>
                size="compact"
                options={[
                  { value: "addons", label: gt("Add-ons") },
                  { value: "packages", label: gt("Packages") },
                  { value: "skills", label: gt("Skills") },
                  { value: "mcp", label: gt("MCP") },
                ]}
                selected={tab}
                onSelect={setTab}
              />
            </View>

            {loading && !overview ? (
              <View className="items-center py-12">
                <AppActivityIndicator />
              </View>
            ) : error && !overview ? (
              <EmptyState variant="plain" title={gt("Could not load add-ons")} detail={error} />
            ) : overview ? (
              <>
                {tab === "addons" ? (
                  <>
                    {agent === "complex" && omoAddons.length > 0 ? (
                      <SettingsSection title={gt("OmO add-ons")}>
                        {omoAddons.map((addon) => (
                          <SettingsSwitchRow
                            key={addon.id}
                            label={addon.name}
                            subtitle={addon.description}
                            value={addon.enabled}
                            disabled={!addon.editable || busyKey !== null}
                            onValueChange={(next) => handleToggleAddon(addon, next)}
                          />
                        ))}
                      </SettingsSection>
                    ) : null}
                    <SettingsSection title={gt("Engine built-ins")}>
                      {engineAddons.length === 0 ? (
                        <View className="px-4 py-3">
                          <Text className="text-sm text-foreground-muted">
                            <T>No engine built-ins available.</T>
                          </Text>
                        </View>
                      ) : (
                        engineAddons.map((addon) => (
                          <SettingsSwitchRow
                            key={addon.id}
                            label={addon.name}
                            subtitle={addon.description}
                            value={addon.enabled}
                            disabled={!addon.editable || busyKey !== null}
                            onValueChange={(next) => handleToggleAddon(addon, next)}
                          />
                        ))
                      )}
                    </SettingsSection>
                  </>
                ) : null}

                {tab === "packages" ? (
                  <>
                    <SettingsSection title={gt("Installed packages")}>
                      {overview.piPackages.length === 0 ? (
                        <View className="px-4 py-3">
                          <Text className="text-sm text-foreground-muted">
                            <T>No packages installed for this agent.</T>
                          </Text>
                        </View>
                      ) : (
                        overview.piPackages.map((pkg) => (
                          <View
                            key={pkg.source}
                            className="flex-row items-center justify-between gap-3 px-4 py-3 border-b border-border-subtle"
                          >
                            <View className="min-w-0 flex-1 gap-0.5">
                              <Text className="text-sm font-t3-medium text-foreground">
                                {pkg.name}
                                {pkg.version ? ` (${pkg.version})` : ""}
                              </Text>
                              {pkg.description ? (
                                <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                                  {pkg.description}
                                </Text>
                              ) : null}
                            </View>
                            <Pressable
                              accessibilityRole="button"
                              disabled={busyKey !== null}
                              onPress={() => handleRemovePackage(pkg)}
                              className="rounded-lg bg-subtle px-3 py-1.5 active:opacity-70"
                            >
                              <Text className="text-xs font-t3-medium text-destructive">
                                <T>Remove</T>
                              </Text>
                            </Pressable>
                          </View>
                        ))
                      )}
                    </SettingsSection>

                    <SettingsSection title={gt("Install from catalog")}>
                      <View className="flex-row items-center gap-2 px-4 py-3">
                        <TextInput
                          value={packageQuery}
                          onChangeText={setPackageQuery}
                          placeholder={gt("Search packages…")}
                          returnKeyType="search"
                          onSubmitEditing={handleSearchPackages}
                          className="min-w-0 flex-1 rounded-xl bg-screen px-3 py-2 text-sm text-foreground"
                        />
                        <Pressable
                          accessibilityRole="button"
                          disabled={searchingPackages}
                          onPress={handleSearchPackages}
                          className="rounded-xl bg-accent px-3.5 py-2 active:opacity-75"
                        >
                          <Text className="text-xs font-t3-semibold text-accent-foreground">
                            {searchingPackages ? gt("…") : gt("Search")}
                          </Text>
                        </Pressable>
                      </View>
                      {searchResults.map((item) => (
                        <View
                          key={item.name}
                          className="flex-row items-center justify-between gap-3 px-4 py-3 border-t border-border-subtle"
                        >
                          <View className="min-w-0 flex-1 gap-0.5">
                            <Text className="text-sm font-t3-medium text-foreground">
                              {item.name}
                            </Text>
                            <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                              {item.description}
                            </Text>
                          </View>
                          <Pressable
                            accessibilityRole="button"
                            disabled={item.installed || busyKey !== null}
                            onPress={() => handleInstallPackage(item.name)}
                            className="rounded-lg bg-subtle px-3 py-1.5 active:opacity-70"
                          >
                            <Text className="text-xs font-t3-medium text-foreground">
                              {item.installed ? gt("Installed") : gt("Install")}
                            </Text>
                          </Pressable>
                        </View>
                      ))}
                    </SettingsSection>
                  </>
                ) : null}

                {tab === "skills" ? (
                  <SettingsSection title={gt("Skills")}>
                    {overview.skills.length === 0 ? (
                      <View className="px-4 py-3">
                        <Text className="text-sm text-foreground-muted">
                          <T>No skills found for this agent.</T>
                        </Text>
                      </View>
                    ) : (
                      overview.skills.map((skill) => (
                        <SettingsSwitchRow
                          key={`${skill.source}:${skill.name}`}
                          label={skill.name}
                          subtitle={skill.source}
                          value={skill.enabled}
                          disabled={!skill.toggleable || busyKey !== null}
                          onValueChange={(next) => handleToggleSkill(skill, next)}
                        />
                      ))
                    )}
                  </SettingsSection>
                ) : null}

                {tab === "mcp" ? (
                  <SettingsSection title={gt("MCP servers")}>
                    {overview.mcpServers.length === 0 ? (
                      <View className="px-4 py-3">
                        <Text className="text-sm text-foreground-muted">
                          <T>No MCP servers configured for this agent.</T>
                        </Text>
                      </View>
                    ) : (
                      overview.mcpServers.map((server) => (
                        <View
                          key={`${server.scope}:${server.name}`}
                          className="border-b border-border-subtle pb-1"
                        >
                          <SettingsSwitchRow
                            label={server.name}
                            subtitle={`${server.scope} · ${server.source}`}
                            value={isMcpEnabled(server)}
                            disabled={busyKey !== null}
                            onValueChange={(next) => handleToggleMcp(server, next)}
                          />
                          {server.scope === "global" ? (
                            <SettingsSwitchRow
                              label={gt("Also in {agent}", { agent: otherAgentLabel })}
                              value={server.shared === true}
                              disabled={busyKey !== null}
                              onValueChange={(next) => handleShareMcp(server, next)}
                            />
                          ) : null}
                          <View className="flex-row justify-end px-4 pb-2">
                            <Pressable
                              accessibilityRole="button"
                              disabled={busyKey !== null}
                              onPress={() => handleDeleteMcp(server)}
                              className="rounded-lg bg-subtle px-3 py-1 active:opacity-70"
                            >
                              <Text className="text-xs font-t3-medium text-destructive">
                                <T>Remove</T>
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      ))
                    )}
                  </SettingsSection>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
