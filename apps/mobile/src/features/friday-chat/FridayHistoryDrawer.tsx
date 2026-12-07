import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { mobilePreferencesAtom } from "../../state/preferences";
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
import type { ChatEngineSnapshot } from "./chatEngine";
import { groupChatHistorySections } from "./chatHistoryGrouping";
import type { ChatSummary } from "./chatTypes";
import { FridayEyeCapsule } from "./FridayEyeCapsule";
import {
  dotoTextStyle,
  FRIDAY_ISLAND_COLORS,
  FRIDAY_ISLAND_RADIUS,
  FRIDAY_ISLAND_SPACE,
  useFridayDotoFont,
} from "./fridayIslandTheme";
import { getFridayChatEngine } from "./fridayChatRuntime";

export function FridayHistoryDrawer(props: {
  readonly snapshot: ChatEngineSnapshot;
  readonly onClose: () => void;
  readonly onSelectWorkspaceTab: (tab: NavigationTab) => void;
  readonly onOpenContext: () => void;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const account = useFridayCloudAccount();
  const engine = getFridayChatEngine();
  const dotoLoaded = useFridayDotoFont();
  const [search, setSearch] = useState("");

  const order = useNavigationTabOrder();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const workspaceTabs = useMemo(() => {
    const savedHidden = AsyncResult.isSuccess(preferences)
      ? preferences.value.hiddenNavigationTabs
      : undefined;
    const hidden = navigationCustomizationAvailable()
      ? resolveHiddenNavigationTabs(savedHidden)
      : [];
    return enabledNavigationTabs(order, hidden);
  }, [order, preferences]);

  const trimmedSearch = search.trim();
  const sections = useMemo(
    () => groupChatHistorySections(props.snapshot.summaries),
    [props.snapshot.summaries],
  );
  const searchHits = trimmedSearch ? engine.search(trimmedSearch) : [];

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
          <Text
            style={[
              dotoTextStyle(dotoLoaded, 19, "800"),
              { color: FRIDAY_ISLAND_COLORS.inkPrimary },
            ]}
          >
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
            backgroundColor: FRIDAY_ISLAND_COLORS.glassFill,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: FRIDAY_ISLAND_COLORS.hairline,
            alignItems: "center",
            justifyContent: "center",
            opacity: props.snapshot.replying ? 0.45 : pressed ? 0.72 : 1,
          })}
        >
          <SymbolView name="square.and.pencil" size={16} tintColor={FRIDAY_ISLAND_COLORS.mint} />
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
          backgroundColor: FRIDAY_ISLAND_COLORS.glassFill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: FRIDAY_ISLAND_COLORS.hairline,
        }}
      >
        <SymbolView name="magnifyingglass" size={14} tintColor={FRIDAY_ISLAND_COLORS.mint} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={gt("Search")}
          placeholderTextColor={FRIDAY_ISLAND_COLORS.inkMuted}
          autoCorrect={false}
          returnKeyType="search"
          selectionColor={FRIDAY_ISLAND_COLORS.mint}
          style={{
            flex: 1,
            fontSize: 15,
            color: FRIDAY_ISLAND_COLORS.inkPrimary,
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
            <SymbolView
              name="xmark.circle.fill"
              size={15}
              tintColor={FRIDAY_ISLAND_COLORS.inkMuted}
            />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 14, gap: 2 }}
      >
        {trimmedSearch ? (
          searchHits.length === 0 ? (
            <View className="items-center py-10">
              <Text style={{ color: FRIDAY_ISLAND_COLORS.inkSecondary, fontSize: 14 }}>
                {gt('No matches for "{query}"', { query: trimmedSearch })}
              </Text>
            </View>
          ) : (
            searchHits.map((hit) => {
              const selected = hit.chat === props.snapshot.chat.id;
              return (
                <Pressable
                  key={hit.id}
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
                      ? FRIDAY_ISLAND_COLORS.mintSoft
                      : pressed
                        ? FRIDAY_ISLAND_COLORS.surfaceSubtle
                        : "transparent",
                  })}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: FRIDAY_ISLAND_COLORS.inkPrimary,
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
                        color: FRIDAY_ISLAND_COLORS.inkSecondary,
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
                    ? FRIDAY_ISLAND_COLORS.mintSoft
                    : pressed
                      ? FRIDAY_ISLAND_COLORS.surfaceSubtle
                      : "transparent",
                  borderWidth: isCurrentEmpty ? StyleSheet.hairlineWidth : 0,
                  borderColor: FRIDAY_ISLAND_COLORS.hairline,
                };
              }}
            >
              <SymbolView
                name="square.and.pencil"
                size={15}
                tintColor={FRIDAY_ISLAND_COLORS.mint}
              />
              <Text
                style={{
                  color: FRIDAY_ISLAND_COLORS.inkPrimary,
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
                  tintColor={FRIDAY_ISLAND_COLORS.mint}
                />
                <Text
                  style={[
                    dotoTextStyle(dotoLoaded, 14, "700"),
                    { color: FRIDAY_ISLAND_COLORS.inkPrimary, marginTop: 4 },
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
                        color: FRIDAY_ISLAND_COLORS.inkSecondary,
                        paddingHorizontal: 12,
                        paddingBottom: 4,
                      },
                    ]}
                  >
                    {section.title}
                  </Text>
                  {section.items.map((summary) => {
                    const selected =
                      summary.id === props.snapshot.chat.id &&
                      props.snapshot.chat.messages.length > 0;
                    return (
                      <Pressable
                        key={summary.id}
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
                            ? FRIDAY_ISLAND_COLORS.mintSoft
                            : pressed
                              ? FRIDAY_ISLAND_COLORS.surfaceSubtle
                              : "transparent",
                          borderWidth: selected ? StyleSheet.hairlineWidth : 0,
                          borderColor: FRIDAY_ISLAND_COLORS.hairline,
                        })}
                      >
                        {summary.pinned ? (
                          <SymbolView name="pin" size={11} tintColor={FRIDAY_ISLAND_COLORS.mint} />
                        ) : null}
                        <Text
                          numberOfLines={1}
                          style={{
                            flex: 1,
                            color: FRIDAY_ISLAND_COLORS.inkPrimary,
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
          backgroundColor: FRIDAY_ISLAND_COLORS.hairline,
        }}
      />

      <View style={{ paddingVertical: 6, paddingHorizontal: 8, gap: 2 }}>
        {workspaceTabs.map((tab) => (
          <Pressable
            key={tab}
            accessibilityRole="button"
            accessibilityLabel={messages(WORKSPACE_TAB_LABELS[tab])}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onClose();
              props.onSelectWorkspaceTab(tab);
            }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 8,
              paddingVertical: 8,
              borderRadius: FRIDAY_ISLAND_RADIUS.chip,
              backgroundColor: pressed ? FRIDAY_ISLAND_COLORS.surfaceSubtle : "transparent",
            })}
          >
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: FRIDAY_ISLAND_COLORS.surfaceSubtle,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView
                name={NAVIGATION_TAB_ICONS[tab]}
                size={15}
                tintColor={FRIDAY_ISLAND_COLORS.inkSecondary}
              />
            </View>
            <Text
              style={{
                flex: 1,
                color: FRIDAY_ISLAND_COLORS.inkPrimary,
                fontSize: 15,
                fontWeight: "500",
              }}
            >
              {messages(WORKSPACE_TAB_LABELS[tab])}
            </Text>
            <SymbolView name="chevron.right" size={11} tintColor={FRIDAY_ISLAND_COLORS.inkMuted} />
          </Pressable>
        ))}

        <View
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: FRIDAY_ISLAND_COLORS.hairline,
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
            backgroundColor: pressed ? FRIDAY_ISLAND_COLORS.surfaceSubtle : "transparent",
          })}
        >
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              backgroundColor: FRIDAY_ISLAND_COLORS.mintSoft,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SymbolView name="brain" size={14} tintColor={FRIDAY_ISLAND_COLORS.mint} />
          </View>
          <Text
            style={{
              flex: 1,
              color: FRIDAY_ISLAND_COLORS.inkPrimary,
              fontSize: 15,
              fontWeight: "500",
            }}
          >
            {gt("Context")}
          </Text>
          <SymbolView name="chevron.right" size={11} tintColor={FRIDAY_ISLAND_COLORS.inkMuted} />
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
            backgroundColor: pressed ? FRIDAY_ISLAND_COLORS.surfaceSubtle : "transparent",
          })}
        >
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              backgroundColor: FRIDAY_ISLAND_COLORS.mintSoft,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                color: FRIDAY_ISLAND_COLORS.mint,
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
                color: FRIDAY_ISLAND_COLORS.inkPrimary,
                fontSize: 14,
                fontWeight: "600",
              }}
            >
              {displayEmail}
            </Text>
            <Text style={{ color: FRIDAY_ISLAND_COLORS.inkSecondary, fontSize: 11 }}>
              {gt("Settings")}
            </Text>
          </View>
          <SymbolView name="gearshape" size={15} tintColor={FRIDAY_ISLAND_COLORS.inkSecondary} />
        </Pressable>
      </View>
    </View>
  );
}
