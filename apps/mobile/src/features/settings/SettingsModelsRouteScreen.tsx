import type { FridayAuthProvider, FridayThinkingLevel } from "@t3tools/shared/fridayApi";
import {
  BUILT_IN_LANE_IDS,
  isBuiltInLaneId,
  resolveLaneDisplays,
  subProviderDisplayName,
  type BuiltInLaneId,
} from "@t3tools/shared/fridayModelLanes";
import * as Haptics from "expo-haptics";
import * as Option from "effect/Option";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { m } from "../../i18n/messages";
import { SubProviderLogo } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import {
  createMobileFridayClient,
  fridayLoadFailure,
  fridayModelSettingsAtom,
} from "../../lib/fridayApi";
import { usePreparedConnection } from "../../state/session";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

const LANE_TITLES = {
  "daily-heavy": msg("Daily Heavy"),
  "geeky-heavy": msg("Obsessive Heavy"),
  "daily-normal": msg("Daily Normal"),
  "geeky-normal": msg("Obsessive Normal"),
} as const satisfies Record<BuiltInLaneId, string>;

const PAD_ROWS: readonly (readonly [BuiltInLaneId, BuiltInLaneId])[] = [
  ["daily-heavy", "geeky-heavy"],
  ["daily-normal", "geeky-normal"],
];

const THINKING_LEVELS: readonly FridayThinkingLevel[] = [
  "off",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

function formatRouteTarget(value: string | Readonly<Record<string, unknown>> | null): string {
  if (value === null) return m(msg("Default"));
  if (typeof value === "string") return value;
  const model = typeof value.model === "string" ? value.model : null;
  const variant = typeof value.variant === "string" ? value.variant : null;
  if (model && variant) return `${model} · ${variant}`;
  return model ?? m(msg("Custom"));
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function SettingsModelsRouteScreen() {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const environmentId = selectedTargets[0]?.environmentId ?? null;
  const preparedOption = usePreparedConnection(environmentId);
  const prepared = Option.getOrNull(preparedOption);

  const settingsAtom = fridayModelSettingsAtom(environmentId);
  const settingsResult = useAtomValue(settingsAtom);
  const reload = useAtomRefresh(settingsAtom);
  const settings = AsyncResult.getOrElse(settingsResult, () => null);
  const routing = settings?.routing ?? null;
  const authProviders = settings?.authProviders ?? [];
  const modelsJson = settings?.modelsJson ?? null;
  const codexBar = settings?.codexBar ?? null;
  const loading = AsyncResult.isInitial(settingsResult);
  const refreshing = settingsResult.waiting && settings !== null;
  const error = fridayLoadFailure(settingsResult, gt("Could not load model settings."));
  const [saving, setSaving] = useState(false);

  const lanes = resolveLaneDisplays(routing);
  const activeProfile: BuiltInLaneId = isBuiltInLaneId(routing?.activeProfile)
    ? routing.activeProfile
    : "daily-normal";

  const handleSelectProfile = (laneId: BuiltInLaneId) => {
    if (!prepared || saving) return;
    void Haptics.selectionAsync();
    setSaving(true);
    const models = createMobileFridayClient(prepared).models;
    void models
      .saveModelRouting({ activeProfile: laneId })
      .then(reload, (err: unknown) => {
        Dialog.alert(
          gt("Could not update profile"),
          errorMessage(err, gt("Failed to save model routing.")),
        );
      })
      .finally(() => {
        setSaving(false);
      });
  };

  const handleSelectThinkingLevel = (level: FridayThinkingLevel) => {
    if (!prepared || saving) return;
    void Haptics.selectionAsync();
    setSaving(true);
    const models = createMobileFridayClient(prepared).models;
    void models
      .saveModelRouting({ thinkingLevel: level })
      .then(reload, (err: unknown) => {
        Dialog.alert(
          gt("Could not update thinking level"),
          errorMessage(err, gt("Failed to save thinking level.")),
        );
      })
      .finally(() => {
        setSaving(false);
      });
  };

  const handleConfigureProvider = (provider: FridayAuthProvider) => {
    if (!prepared) return;
    const models = createMobileFridayClient(prepared).models;
    if (provider.connected && provider.authType === "api_key") {
      Dialog.confirm({
        title: provider.label,
        message: gt("Remove the saved API key for {provider}?", { provider: provider.label }),
        confirmText: gt("Remove"),
        destructive: true,
        onConfirm: () => {
          void models.removeProviderAuth(provider.id).then(reload);
        },
      });
      return;
    }
    Dialog.prompt({
      title: provider.label,
      message: gt("Enter an API key for {provider}.", { provider: provider.label }),
      placeholder: gt("API key"),
      initialValue: "",
      confirmText: gt("Save"),
      onConfirm: (apiKey) => {
        const trimmed = apiKey.trim();
        if (!trimmed) return;
        void models
          .saveApiKey({ providerId: provider.id, apiKey: trimmed })
          .then(reload)
          .catch((err: unknown) => {
            Dialog.alert(gt("Could not save API key"), errorMessage(err, gt("Save failed.")));
          });
      },
    });
  };

  const categoryEntries = Object.entries(routing?.categories ?? {});
  const agentEntries = Object.entries(routing?.agents ?? {});

  return (
    <SettingsScreen title={gt("Models")} menus={[environmentMenu]}>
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
            detail={gt("Connect to a Friday Agents Chat server to manage models and providers.")}
          />
        ) : loading && !routing ? (
          <View className="items-center py-12">
            <AppActivityIndicator />
          </View>
        ) : error && !routing ? (
          <EmptyState variant="plain" title={gt("Could not load models")} detail={error} />
        ) : (
          <>
            {lanes ? (
              <SettingsSection title={gt("Model routing")}>
                <View className="p-3 gap-2" testID="settings-models-pad">
                  <View className="flex-row items-center justify-between px-1">
                    <Text className="text-xs font-t3-medium uppercase tracking-wider text-foreground-muted">
                      <T>Daily</T>
                    </Text>
                    <Text className="text-xs font-t3-medium uppercase tracking-wider text-foreground-muted">
                      <T>Obsessive</T>
                    </Text>
                  </View>
                  {PAD_ROWS.map((row) => (
                    <View key={row[0]} className="flex-row gap-2">
                      {row.map((laneId) => {
                        const lane = lanes[laneId];
                        const selected = activeProfile === laneId;
                        return (
                          <Pressable
                            key={laneId}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: selected }}
                            disabled={saving}
                            onPress={() => handleSelectProfile(laneId)}
                            className={cn(
                              "flex-1 rounded-xl border p-3 gap-1 active:opacity-75",
                              selected
                                ? "border-accent bg-accent/10"
                                : "border-border-subtle bg-screen",
                            )}
                          >
                            <View className="flex-row items-center justify-between gap-1">
                              <Text
                                className="text-xs font-t3-semibold text-foreground"
                                numberOfLines={1}
                              >
                                {messages(LANE_TITLES[laneId])}
                              </Text>
                              <SubProviderLogo subProvider={lane.provider} size={14} />
                            </View>
                            <Text
                              className="text-sm font-t3-medium text-foreground"
                              numberOfLines={1}
                            >
                              {lane.shortName}
                            </Text>
                            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                              {lane.variant}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ))}
                </View>
                {BUILT_IN_LANE_IDS.map((laneId) => {
                  const lane = lanes[laneId];
                  return (
                    <View
                      key={laneId}
                      className="flex-row items-center justify-between gap-3 border-t border-border-subtle px-4 py-3"
                    >
                      <View className="flex-row items-center gap-2.5 min-w-0 flex-1">
                        <SubProviderLogo subProvider={lane.provider} size={16} />
                        <View className="min-w-0 flex-1">
                          <Text className="text-sm font-t3-medium text-foreground">
                            {messages(LANE_TITLES[laneId])}
                          </Text>
                          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                            {subProviderDisplayName(lane.provider)} · {lane.shortName}
                          </Text>
                        </View>
                      </View>
                      <Text className="text-xs font-t3-medium text-foreground-muted">
                        {lane.variant}
                      </Text>
                    </View>
                  );
                })}
              </SettingsSection>
            ) : null}

            <SettingsSection title={gt("Startup defaults")}>
              <View className="flex-row items-center justify-between gap-3 px-4 py-3 border-b border-border-subtle">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Startup model</T>
                </Text>
                <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                  {routing?.defaultModel ?? gt("Follow profile")}
                </Text>
              </View>
              <View className="px-4 py-3 gap-2">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Thinking level</T>
                </Text>
                <SegmentedControl<FridayThinkingLevel>
                  size="compact"
                  options={THINKING_LEVELS.map((level) => ({ value: level, label: level }))}
                  selected={routing?.thinkingLevel ?? "medium"}
                  onSelect={handleSelectThinkingLevel}
                />
              </View>
            </SettingsSection>

            {authProviders.length > 0 ? (
              <SettingsSection title={gt("Providers")}>
                {authProviders.map((provider) => (
                  <Pressable
                    key={provider.id}
                    accessibilityRole="button"
                    onPress={() => handleConfigureProvider(provider)}
                    className="flex-row items-center justify-between gap-3 border-b border-border-subtle px-4 py-3 active:opacity-70"
                  >
                    <View className="flex-row items-center gap-2.5 min-w-0 flex-1">
                      <SubProviderLogo subProvider={provider.id} size={18} />
                      <View className="min-w-0 flex-1">
                        <Text className="text-sm font-t3-medium text-foreground">
                          {provider.label}
                        </Text>
                        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                          {provider.connected
                            ? (provider.accountLabel ?? provider.maskedKey ?? gt("Connected"))
                            : gt("Not connected")}
                        </Text>
                      </View>
                    </View>
                    <Text
                      className={cn(
                        "text-xs font-t3-medium",
                        provider.connected ? "text-foreground" : "text-foreground-muted",
                      )}
                    >
                      {provider.connected ? gt("Connected") : gt("Connect")}
                    </Text>
                  </Pressable>
                ))}
              </SettingsSection>
            ) : null}

            {categoryEntries.length > 0 || agentEntries.length > 0 ? (
              <SettingsSection title={gt("Category & agent routing")}>
                {categoryEntries.map(([name, target]) => (
                  <View
                    key={`cat:${name}`}
                    className="flex-row items-center justify-between gap-3 border-b border-border-subtle px-4 py-2.5"
                  >
                    <Text className="text-sm font-t3-medium text-foreground">{name}</Text>
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {formatRouteTarget(target)}
                    </Text>
                  </View>
                ))}
                {agentEntries.map(([name, target]) => (
                  <View
                    key={`agent:${name}`}
                    className="flex-row items-center justify-between gap-3 border-b border-border-subtle px-4 py-2.5"
                  >
                    <Text className="text-sm font-t3-medium text-foreground">{name}</Text>
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {formatRouteTarget(target)}
                    </Text>
                  </View>
                ))}
              </SettingsSection>
            ) : null}

            {modelsJson && modelsJson.providers.length > 0 ? (
              <SettingsSection title={gt("models.json providers")}>
                {modelsJson.providers.map((provider) => (
                  <View
                    key={provider.id}
                    className="flex-row items-center justify-between gap-3 border-b border-border-subtle px-4 py-3"
                  >
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-t3-medium text-foreground">
                        {provider.name}
                      </Text>
                      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                        {provider.baseUrl ?? provider.api}
                      </Text>
                    </View>
                    <Text className="text-xs text-foreground-muted">
                      {gt("{count} models", { count: provider.models.length })}
                    </Text>
                  </View>
                ))}
              </SettingsSection>
            ) : null}

            {codexBar && codexBar.installed && codexBar.usage.length > 0 ? (
              <SettingsSection title={gt("CodexBar usage")}>
                {codexBar.usage.map((entry) => (
                  <View
                    key={`${entry.provider}:${entry.account ?? ""}`}
                    className="border-b border-border-subtle px-4 py-3 gap-1"
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-sm font-t3-medium text-foreground">
                        {subProviderDisplayName(entry.provider)}
                      </Text>
                      {entry.plan ? (
                        <Text className="text-xs text-foreground-muted">{entry.plan}</Text>
                      ) : null}
                    </View>
                    {entry.windows.map((w) => (
                      <Text key={w.id} className="text-xs text-foreground-muted">
                        {w.label}: {Math.round(w.usedPercent)}%
                        {w.resetDescription ? ` · ${w.resetDescription}` : ""}
                      </Text>
                    ))}
                  </View>
                ))}
              </SettingsSection>
            ) : null}
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
