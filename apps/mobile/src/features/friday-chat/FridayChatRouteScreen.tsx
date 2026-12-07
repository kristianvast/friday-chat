import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { StackActions, useIsFocused, useNavigation, useRoute } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, Platform, Pressable, StyleSheet, View, type AppStateStatus } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import { syncFridayPushRegistration } from "../cloud/fridayPush";
import { shouldStartNewChatOnReturn } from "./backgroundReset";
import type { ChatAgentDispatch } from "./chatTypes";
import { flushUnpairedAgentDispatches, useFridayComposerTarget } from "./composerTarget";
import { FridayChatComposer } from "./FridayChatComposer";
import {
  FridayEmptyChatState,
  FridayMessageRow,
  FridayPendingQuestionCard,
} from "./FridayChatMessages";
import { FridayDrawerContainer } from "./FridayDrawerContainer";
import { FridayEyeCapsule, type FridayEyePhase } from "./FridayEyeCapsule";
import { FridayHistoryDrawer, type DrawerWorkspacePageTab } from "./FridayHistoryDrawer";
import { FridayLivingBackdrop } from "./FridayLivingBackdrop";
import { FridaySignInView } from "./FridaySignInView";
import {
  dotoTextStyle,
  FRIDAY_ISLAND_RADIUS,
  useFridayDotoFont,
  useFridayIslandColors,
} from "./fridayIslandTheme";
import { getFridayChatEngine, useFridayChat } from "./fridayChatRuntime";

export interface FridayChatRouteParams {
  readonly ask?: string;
  readonly text?: string;
  readonly chatId?: string;
  readonly shareText?: string;
  readonly shareImages?: ReadonlyArray<string>;
}

const HEADER_BAR_HEIGHT = 48;

export function FridayChatRouteScreen() {
  const gt = useGT();
  const colors = useFridayIslandColors();
  const navigation = useNavigation();
  const route = useRoute();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const params = route.params as FridayChatRouteParams | undefined;
  const account = useFridayCloudAccount();
  const engine = getFridayChatEngine();
  const snapshot = useFridayChat();
  const dotoLoaded = useFridayDotoFont();
  const [composerTarget, setComposerTarget] = useFridayComposerTarget();
  const [draft, setDraft] = useState("");
  const [composerFocused, setComposerFocused] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handledParamRef = useRef<string | null>(null);
  const backgroundedAtRef = useRef<number | null>(null);

  const nav = navigation as unknown as {
    navigate: (name: string, params?: Record<string, unknown>) => void;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps chat history synchronized with Friday Cloud sign-in
  useEffect(() => {
    if (account.signedIn) {
      void engine.refresh();
    }
  }, [account.signedIn, engine]);

  const onAppStateChange = useEffectEvent((nextState: AppStateStatus) => {
    if (nextState === "background") {
      if (backgroundedAtRef.current === null) backgroundedAtRef.current = Date.now();
      return;
    }
    if (nextState !== "active") return;
    const backgroundedAtMs = backgroundedAtRef.current;
    backgroundedAtRef.current = null;
    const current = engine.getSnapshot();
    if (
      shouldStartNewChatOnReturn({
        backgroundedAtMs,
        returnedAtMs: Date.now(),
        replying: current.replying,
        draft,
        hasMessages: current.chat.messages.length > 0,
      })
    ) {
      engine.newChat();
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks AppState background duration for the 60s new-chat rule
  useEffect(() => {
    const subscription = AppState.addEventListener("change", onAppStateChange);
    return () => subscription.remove();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- acts once on route parameters from deep links, launch arguments, shares, and Siri
  useEffect(() => {
    if (!account.signedIn) return;
    if (params?.chatId && handledParamRef.current !== `chat:${params.chatId}`) {
      handledParamRef.current = `chat:${params.chatId}`;
      setDrawerOpen(false);
      void engine.open(params.chatId);
      return;
    }
    const askPrompt = params?.ask ?? params?.text;
    if (askPrompt && handledParamRef.current !== `ask:${askPrompt}`) {
      handledParamRef.current = `ask:${askPrompt}`;
      setDrawerOpen(false);
      engine.newChat();
      engine.send(askPrompt);
      return;
    }
    if (params?.shareText || params?.shareImages?.length) {
      const shareKey = `share:${params.shareText ?? ""}:${params.shareImages?.length ?? 0}`;
      if (handledParamRef.current !== shareKey) {
        handledParamRef.current = shareKey;
        setDrawerOpen(false);
        engine.newChat();
        engine.send(params.shareText ?? "", params.shareImages ?? []);
      }
    }
  }, [
    account.signedIn,
    engine,
    params?.ask,
    params?.text,
    params?.chatId,
    params?.shareImages,
    params?.shareText,
  ]);

  if (!account.signedIn) {
    if (!account.hydrated) {
      return (
        <View className="flex-1" style={{ backgroundColor: colors.background }}>
          <FridayLivingBackdrop />
        </View>
      );
    }
    return <FridaySignInView />;
  }

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setDraft("");

    if (composerTarget === "friday") {
      engine.send(trimmed);
      return;
    }

    const appended = engine.appendUserMessage(trimmed, {
      agentDispatch: {
        mode: composerTarget,
        initialStatus: "queued",
      },
    });
    if (!appended) return;

    void syncFridayPushRegistration(true);
    void flushUnpairedAgentDispatches(engine);
  };

  const handleOpenAgentThread = (dispatch: ChatAgentDispatch) => {
    if (dispatch.environmentId && dispatch.threadId) {
      navigation.dispatch(
        StackActions.push("Thread", {
          environmentId: dispatch.environmentId,
          threadId: dispatch.threadId,
        }),
      );
      return;
    }
    nav.navigate("Connections");
  };

  const handleOpenDrawerAgentThread = (environmentId: string, threadId: string) => {
    navigation.dispatch(StackActions.push("Thread", { environmentId, threadId }));
  };

  const handleOpenWorkspacePage = (tab: DrawerWorkspacePageTab) => {
    const routeName =
      tab === "pullRequests"
        ? "FridayPullRequests"
        : tab === "issues"
          ? "FridayIssues"
          : tab === "workflows"
            ? "FridayWorkflows"
            : "SettingsUsage";
    navigation.dispatch(StackActions.push(routeName));
  };

  const titleEyePhase: FridayEyePhase = snapshot.replying
    ? snapshot.action.toLowerCase().includes("search")
      ? "searching"
      : "speaking"
    : snapshot.failure
      ? "error"
      : "idle";

  const isEmptyChat = snapshot.chat.messages.length === 0;
  const headerTopPadding = Math.max(insets.top, 14) + 4;
  const listHeaderSpacer = headerTopPadding + HEADER_BAR_HEIGHT + 12;

  return (
    <FridayDrawerContainer
      open={drawerOpen}
      onOpenChange={setDrawerOpen}
      gestureEnabled={isFocused}
      drawer={
        <FridayHistoryDrawer
          snapshot={snapshot}
          onClose={() => setDrawerOpen(false)}
          onOpenAgentThread={handleOpenDrawerAgentThread}
          onOpenWorkspacePage={handleOpenWorkspacePage}
          onOpenContext={() => nav.navigate("FridayContext")}
          onOpenSettings={() => nav.navigate("Settings")}
        />
      }
    >
      <View className="flex-1" style={{ backgroundColor: colors.background }}>
        {isEmptyChat ? <FridayLivingBackdrop /> : null}

        <View className="flex-1">
          {isEmptyChat ? (
            <View className="flex-1" style={{ paddingTop: listHeaderSpacer }}>
              <FridayEmptyChatState
                waitlisted={account.waitlisted}
                draftLength={draft.length}
                composerFocused={composerFocused}
              />
            </View>
          ) : (
            // oxlint-disable-next-line t3code/require-registered-list-scroll -- NativeScrollView is passed through the iOS-only spread below; the prop rejects undefined.
            <KeyboardAwareLegendList
              {...(Platform.OS === "ios" ? { ScrollViewComponent: NativeScrollView } : {})}
              data={[...snapshot.chat.messages]}
              keyExtractor={(item) => item.id}
              estimatedItemSize={96}
              maintainScrollAtEnd
              maintainScrollAtEndThreshold={0.2}
              style={{ flex: 1 }}
              contentInsetAdjustmentBehavior="never"
              ListHeaderComponent={<View style={{ height: listHeaderSpacer }} />}
              ListFooterComponent={
                snapshot.failure ? (
                  <View
                    style={{
                      marginHorizontal: 16,
                      marginTop: 8,
                      padding: 12,
                      borderRadius: FRIDAY_ISLAND_RADIUS.card,
                      backgroundColor: colors.dangerSoft,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: colors.dangerBorder,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <FridayEyeCapsule width={32} height={20} phase="error" />
                    <Text
                      style={{
                        flex: 1,
                        color: colors.danger,
                        fontSize: 14,
                        lineHeight: 19,
                      }}
                    >
                      {snapshot.failure}
                    </Text>
                  </View>
                ) : null
              }
              contentContainerStyle={{ paddingBottom: 16 }}
              renderItem={({ item }) => (
                <FridayMessageRow
                  message={item}
                  isStreaming={snapshot.replying && snapshot.replyID === item.id}
                  activeAction={snapshot.action}
                  onOpenAgentThread={handleOpenAgentThread}
                />
              )}
            />
          )}

          {snapshot.pendingQuestion ? (
            <FridayPendingQuestionCard
              pending={snapshot.pendingQuestion}
              onSubmit={(answers, text) => engine.submitQuestionAnswer(answers, text)}
              onCancel={() => engine.cancelQuestion()}
            />
          ) : null}

          <FridayChatComposer
            draft={draft}
            onChangeDraft={setDraft}
            onFocusChange={setComposerFocused}
            replying={snapshot.replying}
            target={composerTarget}
            onSelectTarget={setComposerTarget}
            onSend={handleSend}
            onStop={() => engine.stop()}
            onOpenVoice={() => nav.navigate("FridayVoice")}
          />
        </View>

        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            paddingTop: headerTopPadding,
            paddingHorizontal: 14,
            height: headerTopPadding + HEADER_BAR_HEIGHT,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Pressable
            testID="friday-drawer-button"
            accessibilityRole="button"
            accessibilityLabel={gt("History")}
            onPress={() => {
              void Haptics.selectionAsync();
              setDrawerOpen((open) => !open);
            }}
            style={({ pressed }) => ({
              width: 40,
              height: 40,
              borderRadius: 20,
              backgroundColor: colors.glassFill,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.hairline,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <SymbolView name="line.3.horizontal" size={17} tintColor={colors.inkPrimary} />
          </Pressable>

          <Pressable
            testID="friday-mode-pill"
            accessibilityRole="button"
            accessibilityLabel={gt("Toggle chat mode")}
            onPress={() => {
              void Haptics.selectionAsync();
              engine.setMode(snapshot.mode === "thinking" ? "fast" : "thinking");
            }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 12,
              height: 38,
              borderRadius: FRIDAY_ISLAND_RADIUS.pill,
              backgroundColor: colors.glassFill,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: snapshot.replying ? colors.hairlineStrong : colors.hairline,
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <FridayEyeCapsule
              width={28}
              height={17}
              phase={titleEyePhase}
              glow={snapshot.replying}
            />
            <Text style={[dotoTextStyle(dotoLoaded, 16, "800"), { color: colors.inkPrimary }]}>
              {gt("Friday")}
            </Text>
            <Text style={[dotoTextStyle(dotoLoaded, 12, "800"), { color: colors.accent }]}>
              {snapshot.mode === "thinking" ? gt("Thinking") : gt("Fast")}
            </Text>
          </Pressable>

          <Pressable
            testID="friday-new-chat-button"
            accessibilityRole="button"
            accessibilityLabel={gt("New chat")}
            disabled={snapshot.replying}
            onPress={() => {
              void Haptics.selectionAsync();
              engine.newChat();
            }}
            style={({ pressed }) => ({
              width: 40,
              height: 40,
              borderRadius: 20,
              backgroundColor: colors.glassFill,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.hairline,
              alignItems: "center",
              justifyContent: "center",
              opacity: snapshot.replying ? 0.45 : pressed ? 0.72 : 1,
            })}
          >
            <SymbolView name="square.and.pencil" size={16} tintColor={colors.inkPrimary} />
          </Pressable>
        </View>
      </View>
    </FridayDrawerContainer>
  );
}
