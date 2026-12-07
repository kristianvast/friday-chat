import { useAtomValue } from "@effect/atom-react";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { CASUAL_PROVIDER_INSTANCE_ID } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { mobilePreferencesAtom } from "../../state/preferences";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import {
  enabledNavigationTabs,
  navigationCustomizationAvailable,
  resolveHiddenNavigationTabs,
  type NavigationTab,
} from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  useNavigationTabOrder,
  WORKSPACE_TAB_LABELS,
} from "../layout/workspace/navigation-tabs";
import {
  ThreadRowStatus,
  threadRowStatusLabel,
  type ThreadRowStatusValue,
} from "../threads/thread-list-v2-items";
import {
  useThreadRowProviderInstanceResolver,
  type ThreadRowProviderInstance,
} from "../threads/thread-provider-instance";
import { resolveThreadListV2RowStatus, type ThreadListV2Status } from "../threads/threadListV2";
import type { ChatEngineSnapshot } from "./chatEngine";
import {
  drawerThreadUpdatedMs,
  groupChatHistorySections,
  searchDrawerThreads,
} from "./chatHistoryGrouping";
import type { ChatSearchHit, ChatSummary } from "./chatTypes";
import { FridayEyeCapsule } from "./FridayEyeCapsule";
import {
  dotoTextStyle,
  FRIDAY_ISLAND_RADIUS,
  FRIDAY_ISLAND_SPACE,
  useFridayDotoFont,
  useFridayIslandColors,
} from "./fridayIslandTheme";
import { getFridayChatEngine } from "./fridayChatRuntime";
import { COMPLEX_AGENT_INSTANCE_ID } from "./macAgentTarget";

export type DrawerWorkspacePageTab = Exclude<NavigationTab, "threads">;

const ACTIVE_OR_ATTENTION_STATUSES: ReadonlySet<ThreadListV2Status> = new Set([
  "approval",
  "input",
  "request",
  "working",
  "waiting",
  "failed",
  "limited",
]);

function resolveDrawerThreadStatus(thread: EnvironmentThreadShell): ThreadRowStatusValue | null {
  const status = resolveThreadListV2RowStatus(thread);
  if (!ACTIVE_OR_ATTENTION_STATUSES.has(status)) return null;
  const label = threadRowStatusLabel(status, {
    goalActive: thread.goal?.status === "active",
    unread: false,
  });
  if (!label) return null;
  const timerStartedAt =
    status === "working" || status === "waiting" ? resolveThreadWorkingStartedAt(thread) : null;
  return { kind: "run", label, timerStartedAt };
}

function AgentThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly resolveProviderInstance: (
    thread: EnvironmentThreadShell,
  ) => ThreadRowProviderInstance | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const colors = useFridayIslandColors();
  const { thread } = props;
  const instanceId =
    thread.runtime?.providerInstanceId ??
    thread.modelSelection.instanceId ??
    thread.providerInstanceId;
  const badge =
    instanceId === CASUAL_PROVIDER_INSTANCE_ID
      ? { text: gt("Casual", { $context: "agent mode for quick, small jobs" }), accent: true }
      : instanceId === COMPLEX_AGENT_INSTANCE_ID
        ? { text: gt("Complex", { $context: "agent mode for big, long jobs" }), accent: true }
        : (() => {
            const resolved = props.resolveProviderInstance(thread);
            return resolved ? { text: resolved.displayName, accent: false } : null;
          })();
  const statusValue = resolveDrawerThreadStatus(thread);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderRadius: FRIDAY_ISLAND_RADIUS.chip,
        backgroundColor: pressed ? colors.surfaceSubtle : "transparent",
      })}
    >
      {thread.pinnedAt !== null ? (
        <SymbolView name="pin" size={11} tintColor={colors.accent} />
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: colors.inkPrimary,
          fontSize: 15,
        }}
      >
        {thread.title.trim() || gt("Thread", { $context: "fallback name for an untitled thread" })}
      </Text>
      {statusValue ? (
        <ThreadRowStatus
          environmentId={thread.environmentId}
          selected={false}
          value={statusValue}
        />
      ) : null}
      {badge ? (
        <View
          style={{
            paddingHorizontal: 7,
            paddingVertical: 2,
            borderRadius: FRIDAY_ISLAND_RADIUS.pill,
            backgroundColor: badge.accent ? colors.accentSoft : colors.surfaceSubtle,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: badge.accent ? colors.hairline : colors.rimSubtle,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              color: badge.accent ? colors.accent : colors.inkSecondary,
              fontSize: 11,
              fontWeight: "600",
            }}
          >
            {badge.text}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

type CombinedSearchHit =
  | {
      readonly kind: "friday";
      readonly key: string;
      readonly updatedMs: number;
      readonly hit: ChatSearchHit;
    }
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly updatedMs: number;
      readonly thread: EnvironmentThreadShell;
    };

export function FridayHistoryDrawer(props: {
  readonly snapshot: ChatEngineSnapshot;
  readonly onClose: () => void;
  readonly onOpenAgentThread: (environmentId: string, threadId: string) => void;
  readonly onOpenWorkspacePage: (tab: DrawerWorkspacePageTab) => void;
  readonly onOpenContext: () => void;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  const colors = useFridayIslandColors();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const account = useFridayCloudAccount();
  const engine = getFridayChatEngine();
  const dotoLoaded = useFridayDotoFont();
  const [search, setSearch] = useState("");

  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const { providersByEnvironmentId } = useAtomValue(threadListEnvironmentsAtom);
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(providersByEnvironmentId);

  const order = useNavigationTabOrder();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const workspaceTabs = useMemo((): ReadonlyArray<DrawerWorkspacePageTab> => {
    const savedHidden = AsyncResult.isSuccess(preferences)
      ? preferences.value.hiddenNavigationTabs
      : undefined;
    const hidden = navigationCustomizationAvailable()
      ? resolveHiddenNavigationTabs(savedHidden)
      : [];
    return enabledNavigationTabs(order, hidden).filter(
      (tab): tab is DrawerWorkspacePageTab => tab !== "threads",
    );
  }, [order, preferences]);

  const trimmedSearch = search.trim();
  const sections = useMemo(
    () => groupChatHistorySections(props.snapshot.summaries, threads),
    [props.snapshot.summaries, threads],
  );
  const combinedSearchHits = useMemo((): ReadonlyArray<CombinedSearchHit> => {
    if (!trimmedSearch) return [];
    const fridayHits: CombinedSearchHit[] = engine.search(trimmedSearch).map((hit) => ({
      kind: "friday",
      key: `friday:${hit.id}`,
      updatedMs: hit.updated * 1000,
      hit,
    }));
    const threadHits: CombinedSearchHit[] = searchDrawerThreads(threads, trimmedSearch).map(
      (thread) => ({
        kind: "thread",
        key: `thread:${thread.environmentId}:${thread.id}`,
        updatedMs: drawerThreadUpdatedMs(thread),
        thread,
      }),
    );
    return [...fridayHits, ...threadHits].sort((a, b) => b.updatedMs - a.updatedMs);
  }, [engine, threads, trimmedSearch]);

  const displayEmail = account.email?.trim() || gt("Friday Account");
  const accountInitial = displayEmail.slice(0, 1).toUpperCase();

  const handleNewChat = () => {
    void Haptics.selectionAsync();
    engine.newChat();
    setSearch("");
    props.onClose();
  };

  const handleOpenChat = (summary: ChatSummary) => {
    void Haptics.selectionAsync();
    props.onClose();
    void engine.open(summary.id);
  };

  const handleOpenThread = (thread: EnvironmentThreadShell) => {
    void Haptics.selectionAsync();
    props.onClose();
    props.onOpenAgentThread(String(thread.environmentId), String(thread.id));
  };

  return (
    <View
      className="flex-1"
      style={{
        paddingTop: Math.max(insets.top, 16),
        paddingBottom: Math.max(insets.bottom, 12),
      }}
    >
      <View
        className="flex-row items-center justify-between"
        style={{
          paddingHorizontal: 14,
          paddingTop: 8,
          paddingBottom: 10,
        }}
      >
        <View className="flex-row items-center" style={{ gap: 10 }}>
          <FridayEyeCapsule width={36} height={22} />
          <Text style={[dotoTextStyle(dotoLoaded, 19, "800"), { color: colors.inkPrimary }]}>
            {gt("Friday")}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("New chat")}
          disabled={props.snapshot.replying}
          onPress={handleNewChat}
          style={({ pressed }) => ({
            width: 34,
            height: 34,
            borderRadius: FRIDAY_ISLAND_RADIUS.chip,
            borderCurve: "continuous",
            backgroundColor: colors.glassFill,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.hairline,
            alignItems: "center",
            justifyContent: "center",
            opacity: props.snapshot.replying ? 0.45 : pressed ? 0.72 : 1,
          })}
        >
          <SymbolView name="square.and.pencil" size={16} tintColor={colors.accent} />
        </Pressable>
      </View>

      <View
        className="flex-row items-center"
        style={{
          marginHorizontal: 14,
          marginBottom: 10,
          paddingHorizontal: 11,
          height: 38,
          gap: 7,
          borderRadius: 12,
          borderCurve: "continuous",
          backgroundColor: colors.glassFill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
        }}
      >
        <SymbolView name="magnifyingglass" size={14} tintColor={colors.accent} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={gt("Search")}
          placeholderTextColor={colors.inkMuted}
          autoCorrect={false}
          returnKeyType="search"
          selectionColor={colors.accent}
          style={{
            flex: 1,
            fontSize: 15,
            color: colors.inkPrimary,
            paddingVertical: 0,
          }}
        />
        {search.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Clear search")}
            onPress={() => setSearch("")}
            hitSlop={8}
          >
            <SymbolView name="xmark.circle.fill" size={15} tintColor={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 14, gap: 2 }}
      >
        {trimmedSearch ? (
          combinedSearchHits.length === 0 ? (
            <View className="items-center py-10">
              <Text style={{ color: colors.inkSecondary, fontSize: 14 }}>
                {gt('No matches for "{query}"', { query: trimmedSearch })}
              </Text>
            </View>
          ) : (
            combinedSearchHits.map((entry) => {
              if (entry.kind === "thread") {
                return (
                  <AgentThreadRow
                    key={entry.key}
                    thread={entry.thread}
                    resolveProviderInstance={resolveProviderInstance}
                    onPress={() => handleOpenThread(entry.thread)}
                  />
                );
              }
              const { hit } = entry;
              const selected = hit.chat === props.snapshot.chat.id;
              return (
                <Pressable
                  key={entry.key}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onClose();
                    void engine.open(hit.chat);
                  }}
                  style={({ pressed }) => ({
                    paddingHorizontal: 12,
                    paddingVertical: 9,
                    borderRadius: FRIDAY_ISLAND_RADIUS.chip,
                    backgroundColor: selected
                      ? colors.accentSoft
                      : pressed
                        ? colors.surfaceSubtle
                        : "transparent",
                  })}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.inkPrimary,
                      fontSize: 14,
                      fontWeight: "600",
                    }}
                  >
                    {hit.title || gt("New chat")}
                  </Text>
                  {hit.excerpt ? (
                    <Text
                      numberOfLines={2}
                      style={{
                        color: colors.inkSecondary,
                        fontSize: 12,
                        marginTop: 2,
                      }}
                    >
                      {hit.excerpt}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })
          )
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              disabled={props.snapshot.replying}
              onPress={handleNewChat}
              style={({ pressed }) => {
                const isCurrentEmpty = props.snapshot.chat.messages.length === 0;
                return {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: FRIDAY_ISLAND_RADIUS.chip,
                  backgroundColor: isCurrentEmpty
                    ? colors.accentSoft
                    : pressed
                      ? colors.surfaceSubtle
                      : "transparent",
                  borderWidth: isCurrentEmpty ? StyleSheet.hairlineWidth : 0,
                  borderColor: colors.hairline,
                };
              }}
            >
              <SymbolView name="square.and.pencil" size={15} tintColor={colors.accent} />
              <Text
                style={{
                  color: colors.inkPrimary,
                  fontSize: 15,
                  fontWeight: "600",
                }}
              >
                {gt("New chat")}
              </Text>
            </Pressable>

            {sections.length === 0 ? (
              <View
                className="items-center"
                style={{ paddingVertical: 32, paddingHorizontal: 16, gap: 6 }}
              >
                <SymbolView
                  name="bubble.left.and.bubble.right"
                  size={24}
                  tintColor={colors.accent}
                />
                <Text
                  style={[
                    dotoTextStyle(dotoLoaded, 14, "700"),
                    { color: colors.inkPrimary, marginTop: 4 },
                  ]}
                >
                  {gt("No chats yet")}
                </Text>
              </View>
            ) : (
              sections.map((section) => (
                <View key={section.id} style={{ marginTop: 12 }}>
                  <Text
                    style={[
                      dotoTextStyle(dotoLoaded, 12, "800"),
                      {
                        color: colors.inkSecondary,
                        paddingHorizontal: 12,
                        paddingBottom: 4,
                      },
                    ]}
                  >
                    {section.title}
                  </Text>
                  {section.items.map((item) => {
                    if (item.kind === "thread") {
                      return (
                        <AgentThreadRow
                          key={item.key}
                          thread={item.thread}
                          resolveProviderInstance={resolveProviderInstance}
                          onPress={() => handleOpenThread(item.thread)}
                        />
                      );
                    }
                    const { summary } = item;
                    const selected =
                      summary.id === props.snapshot.chat.id &&
                      props.snapshot.chat.messages.length > 0;
                    return (
                      <Pressable
                        key={item.key}
                        accessibilityRole="button"
                        onPress={() => handleOpenChat(summary)}
                        style={({ pressed }) => ({
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                          paddingHorizontal: 12,
                          paddingVertical: 9,
                          borderRadius: FRIDAY_ISLAND_RADIUS.chip,
                          backgroundColor: selected
                            ? colors.accentSoft
                            : pressed
                              ? colors.surfaceSubtle
                              : "transparent",
                          borderWidth: selected ? StyleSheet.hairlineWidth : 0,
                          borderColor: colors.hairline,
                        })}
                      >
                        {summary.pinned ? (
                          <SymbolView name="pin" size={11} tintColor={colors.accent} />
                        ) : null}
                        <Text
                          numberOfLines={1}
                          style={{
                            flex: 1,
                            color: colors.inkPrimary,
                            fontSize: 15,
                          }}
                        >
                          {summary.title || gt("New chat")}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ))
            )}
          </>
        )}
      </ScrollView>

      <View
        style={{
          height: StyleSheet.hairlineWidth,
          backgroundColor: colors.hairline,
        }}
      />

      <View style={{ paddingVertical: 6, paddingHorizontal: 8, gap: 2 }}>
        {workspaceTabs.map((tab) => (
          <Pressable
            key={tab}
            testID={`friday-drawer-tab-${tab}`}
            accessibilityRole="button"
            accessibilityLabel={messages(WORKSPACE_TAB_LABELS[tab])}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onClose();
              props.onOpenWorkspacePage(tab);
            }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 8,
              paddingVertical: 8,
              borderRadius: FRIDAY_ISLAND_RADIUS.chip,
              backgroundColor: pressed ? colors.surfaceSubtle : "transparent",
            })}
          >
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: colors.surfaceSubtle,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView
                name={NAVIGATION_TAB_ICONS[tab]}
                size={15}
                tintColor={colors.inkSecondary}
              />
            </View>
            <Text
              style={{
                flex: 1,
                color: colors.inkPrimary,
                fontSize: 15,
                fontWeight: "500",
              }}
            >
              {messages(WORKSPACE_TAB_LABELS[tab])}
            </Text>
            <SymbolView name="chevron.right" size={11} tintColor={colors.inkMuted} />
          </Pressable>
        ))}

        <View
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: colors.hairline,
            marginVertical: FRIDAY_ISLAND_SPACE.xs,
            marginHorizontal: 6,
          }}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Context")}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onClose();
            props.onOpenContext();
          }}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: 8,
            paddingVertical: 8,
            borderRadius: FRIDAY_ISLAND_RADIUS.chip,
            backgroundColor: pressed ? colors.surfaceSubtle : "transparent",
          })}
        >
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              backgroundColor: colors.accentSoft,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SymbolView name="brain" size={14} tintColor={colors.accent} />
          </View>
          <Text
            style={{
              flex: 1,
              color: colors.inkPrimary,
              fontSize: 15,
              fontWeight: "500",
            }}
          >
            {gt("Context")}
          </Text>
          <SymbolView name="chevron.right" size={11} tintColor={colors.inkMuted} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Settings")}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onClose();
            props.onOpenSettings();
          }}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: 8,
            paddingVertical: 8,
            borderRadius: FRIDAY_ISLAND_RADIUS.chip,
            backgroundColor: pressed ? colors.surfaceSubtle : "transparent",
          })}
        >
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              backgroundColor: colors.accentSoft,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                color: colors.accent,
                fontSize: 12,
                fontWeight: "700",
              }}
            >
              {accountInitial}
            </Text>
          </View>
          <View className="min-w-0 flex-1">
            <Text
              numberOfLines={1}
              style={{
                color: colors.inkPrimary,
                fontSize: 14,
                fontWeight: "600",
              }}
            >
              {displayEmail}
            </Text>
            <Text style={{ color: colors.inkSecondary, fontSize: 11 }}>{gt("Settings")}</Text>
          </View>
          <SymbolView name="gearshape" size={15} tintColor={colors.inkSecondary} />
        </Pressable>
      </View>
    </View>
  );
}
