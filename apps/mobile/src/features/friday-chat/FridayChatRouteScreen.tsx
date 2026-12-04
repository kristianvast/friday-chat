import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { useNavigation, useRoute } from "@react-navigation/native";
import { Image } from "expo-image";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type TextInputInstance,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";

import {
  COMPOSER_BOTTOM_GUTTER,
  ComposerSurface,
  useCompactComposerEditor,
  useComposerBottomInset,
  useComposerChrome,
  useComposerTextStyle,
} from "../../components/ComposerSurface";
import { FridayMark } from "../../components/FridayMark";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { ListRow } from "../../components/ui/ListRow";
import { Notice } from "../../components/ui/Notice";
import { SearchField } from "../../components/ui/SearchField";
import { Sheet } from "../../components/ui/Sheet";
import { Toolbar } from "../../components/ui/Toolbar";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { ComposerEditor as NativeComposerEditor } from "../../native/T3ComposerEditor";
import { useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { CollapsibleUserMessageBody } from "../threads/CollapsibleUserMessageBody";
import type { ChatMessage, ChatQuestionAnswer, PendingChatQuestion } from "./chatTypes";
import { getFridayChatEngine, useFridayChat } from "./fridayChatRuntime";

export interface FridayChatRouteParams {
  readonly ask?: string;
  readonly text?: string;
  readonly chatId?: string;
  readonly shareText?: string;
  readonly shareImages?: ReadonlyArray<string>;
}

const SUGGESTIONS = [
  msg("What's on my Today list?"),
  msg("Summarize my day on the Mac"),
  msg("Open the ferry timetable on my Mac"),
] as const;

function ThoughtDisclosure(props: {
  readonly thought: string;
  readonly seconds?: number | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const label =
    props.seconds !== undefined
      ? gt("Thought for {seconds}s", { seconds: Math.max(1, Math.round(props.seconds)) })
      : gt("Thinking");
  return (
    <View className="mb-2 rounded-xl border border-border bg-subtle px-3 py-2">
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen((v) => !v)}
        className="flex-row items-center justify-between"
      >
        <View className="flex-row items-center gap-2">
          <SymbolView name="brain" size={13} tintColorClassName="accent-foreground-muted" />
          <Text className="text-xs font-t3-medium text-foreground-muted">{label}</Text>
        </View>
        <SymbolView
          name={open ? "chevron.up" : "chevron.down"}
          size={12}
          tintColorClassName="accent-foreground-muted"
        />
      </Pressable>
      {open ? (
        <Text className="mt-2 text-xs leading-5 text-foreground-muted" selectable>
          {props.thought}
        </Text>
      ) : null}
    </View>
  );
}

function PendingQuestionCard(props: {
  readonly pending: PendingChatQuestion;
  readonly onSubmit: (answers: Record<string, ChatQuestionAnswer>, text: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [selected, setSelected] = useState<Record<string, ReadonlyArray<string>>>({});
  const [note, setNote] = useState("");

  const toggleOption = (qId: string, label: string, multi: boolean) => {
    setSelected((prev) => {
      const current = prev[qId] ?? [];
      if (multi) {
        return {
          ...prev,
          [qId]: current.includes(label) ? current.filter((x) => x !== label) : [...current, label],
        };
      }
      return { ...prev, [qId]: [label] };
    });
  };

  const handleSubmit = () => {
    const answers: Record<string, ChatQuestionAnswer> = {};
    for (const q of props.pending.questions) {
      answers[q.id] = {
        selected: selected[q.id] ?? [],
        text: note.trim(),
      };
    }
    props.onSubmit(answers, note.trim());
  };

  return (
    <View className="mx-4 mb-3 rounded-2xl border border-border bg-grouped-card p-4">
      {props.pending.title ? (
        <Text className="mb-2 text-sm font-t3-bold text-foreground">{props.pending.title}</Text>
      ) : null}
      {props.pending.questions.map((q) => {
        const picked = selected[q.id] ?? [];
        return (
          <View key={q.id} className="mb-3 gap-2">
            <Text className="text-sm font-t3-medium text-foreground">{q.question}</Text>
            <View className="gap-1.5">
              {q.options.map((opt) => {
                const active = picked.includes(opt.label);
                return (
                  <Pressable
                    key={opt.label}
                    accessibilityRole="button"
                    onPress={() => toggleOption(q.id, opt.label, q.multiSelect)}
                    className={
                      active
                        ? "rounded-xl border border-primary bg-primary/15 px-3 py-2"
                        : "rounded-xl border border-border bg-screen px-3 py-2"
                    }
                  >
                    <Text className="text-sm font-t3-medium text-foreground">{opt.label}</Text>
                    {opt.description ? (
                      <Text className="text-xs text-foreground-muted">{opt.description}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder={gt("Optional note…")}
        className="mb-3 rounded-xl border border-input-border bg-input px-3 py-2 text-sm text-foreground"
      />
      <View className="flex-row justify-end gap-2">
        <Button label={gt("Skip")} size="compact" tone="secondary" onPress={props.onCancel} />
        <Button label={gt("Answer")} size="compact" tone="primary" onPress={handleSubmit} />
      </View>
    </View>
  );
}

function MessageRow(props: {
  readonly message: ChatMessage;
  readonly isStreaming: boolean;
  readonly activeAction: string;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const theme = useUniwindTheme();
  const markdownStyles = useMarkdownPreviewStyles();
  const bubbleColor = theme["--color-user-bubble"];

  if (props.message.role === "user") {
    return (
      <View className="items-end px-4 py-2">
        <View className="max-w-[85%] rounded-2xl bg-user-bubble px-3.5 py-2.5">
          {props.message.images.length > 0 ? (
            <View className="mb-2 flex-row flex-wrap gap-2">
              {props.message.images.map((b64, idx) => (
                <Image
                  // oxlint-disable-next-line react/no-array-index-key -- a message's images only grow, so the position is the identity
                  key={`${props.message.id}-img-${idx}`}
                  source={{ uri: `data:image/jpeg;base64,${b64}` }}
                  style={{ width: 120, height: 120, borderRadius: 10 }}
                />
              ))}
            </View>
          ) : null}
          {props.message.text.length > 0 ? (
            <CollapsibleUserMessageBody
              collapsible
              expanded={expanded}
              onToggle={() => setExpanded((v) => !v)}
              bubbleColor={bubbleColor}
            >
              <Text className="text-base leading-6 text-user-bubble-foreground" selectable>
                {props.message.text}
              </Text>
            </CollapsibleUserMessageBody>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View className="px-4 py-2">
      {props.message.actions.length > 0 ? (
        <View className="mb-2 flex-row flex-wrap gap-1.5">
          {props.message.actions.map((act) => (
            <View
              key={act}
              className="flex-row items-center gap-1.5 rounded-full border border-border bg-subtle px-2.5 py-1"
            >
              {props.isStreaming && props.activeAction === act ? (
                <AppActivityIndicator size="small" colorClassName="accent-primary-text" />
              ) : (
                <SymbolView
                  name="checkmark.circle.fill"
                  size={12}
                  tintColorClassName="accent-primary-text"
                />
              )}
              <Text className="text-xs font-t3-medium text-foreground-muted">{act}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {props.message.thought.length > 0 ? (
        <ThoughtDisclosure thought={props.message.thought} seconds={props.message.thoughtSeconds} />
      ) : null}

      {props.message.text.length > 0 ? (
        <SelectableMarkdownText
          markdown={props.message.text}
          textStyle={markdownStyles.nativeTextStyle}
          onLinkPress={(href) => {
            void tryOpenWebLink(href);
          }}
        />
      ) : props.isStreaming ? (
        <View className="flex-row items-center gap-2 py-2">
          <AppActivityIndicator size="small" colorClassName="accent-foreground-muted" />
          <Text className="text-sm text-foreground-muted">
            {props.activeAction || gt("Thinking…")}
          </Text>
        </View>
      ) : null}

      {props.message.images.length > 0 ? (
        <View className="mt-2 gap-2">
          {props.message.images.map((b64, idx) => (
            <Image
              // oxlint-disable-next-line react/no-array-index-key -- a message's images only grow, so the position is the identity
              key={`${props.message.id}-gen-${idx}`}
              source={{ uri: `data:image/jpeg;base64,${b64}` }}
              style={{ width: 240, height: 240, borderRadius: 14 }}
            />
          ))}
        </View>
      ) : null}

      {props.message.sources.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-2">
          <View className="flex-row gap-2">
            {props.message.sources.map((src) => (
              <Pressable
                key={src.url}
                accessibilityRole="link"
                onPress={() => {
                  void tryOpenWebLink(src.url);
                }}
                className="flex-row items-center gap-1.5 rounded-full border border-border bg-subtle px-3 py-1 active:opacity-70"
              >
                <SymbolView name="link" size={11} tintColorClassName="accent-foreground-muted" />
                <Text className="max-w-[180px] text-xs text-foreground-muted" numberOfLines={1}>
                  {src.site || src.title}
                </Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}

export function FridayChatRouteScreen() {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const route = useRoute();
  const params = route.params as FridayChatRouteParams | undefined;
  const account = useFridayCloudAccount();
  const engine = getFridayChatEngine();
  const snapshot = useFridayChat();
  const contentTopInset = useContentTopInset();
  const composerChrome = useComposerChrome();
  const bottomInset = useComposerBottomInset();
  const keyboardHeight = useKeyboardState((state) => state.height);
  const bodyRole = useScaledTextRole("body");
  const editorTextStyle = useComposerTextStyle(bodyRole);
  const [draft, setDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<TextInputInstance | null>(null);
  const listRef = useRef<LegendListRef>(null);
  const handledParamRef = useRef<string | null>(null);
  const compact = useCompactComposerEditor(bodyRole, draft, true);

  const nav = navigation as unknown as {
    navigate: (name: string, params?: Record<string, unknown>) => void;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the chat list in step with the Friday Cloud sign-in
  useEffect(() => {
    if (account.signedIn) {
      void engine.refresh();
    }
  }, [account.signedIn, engine]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- acts once on route parameters from deep links, shares and Siri
  useEffect(() => {
    if (!account.signedIn) return;
    if (params?.chatId && handledParamRef.current !== `chat:${params.chatId}`) {
      handledParamRef.current = `chat:${params.chatId}`;
      void engine.open(params.chatId);
      return;
    }
    const askPrompt = params?.ask ?? params?.text;
    if (askPrompt && handledParamRef.current !== `ask:${askPrompt}`) {
      handledParamRef.current = `ask:${askPrompt}`;
      engine.newChat();
      engine.send(askPrompt);
      return;
    }
    if (
      (params?.shareText || (params?.shareImages && params.shareImages.length > 0)) &&
      handledParamRef.current !==
        `share:${params.shareText ?? ""}:${params.shareImages?.length ?? 0}`
    ) {
      handledParamRef.current = `share:${params.shareText ?? ""}:${params.shareImages?.length ?? 0}`;
      engine.newChat();
      engine.send(params.shareText ?? "", params.shareImages ?? []);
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

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setDraft("");
    engine.send(trimmed);
  };

  const searchHits = searchQuery.trim().length > 0 ? engine.search(searchQuery) : [];

  return (
    <View className="flex-1 bg-screen">
      <NativeStackScreenOptions options={{ title: gt("Friday"), headerShown: true }} />
      <Toolbar placement="right">
        <Toolbar.Button
          accessibilityLabel={gt("Context")}
          icon="brain"
          onPress={() => nav.navigate("FridayContext")}
        />
        <Toolbar.Button
          accessibilityLabel={gt("History")}
          icon="clock"
          onPress={() => setHistoryOpen(true)}
        />
        <Toolbar.Button
          accessibilityLabel={gt("New chat")}
          icon="square.and.pencil"
          disabled={snapshot.replying}
          onPress={() => engine.newChat()}
        />
      </Toolbar>

      {!account.signedIn ? (
        <View className="flex-1 items-center justify-center px-8">
          <FridayMark size={56} />
          <View className="mt-4 w-full max-w-[360px]">
            <EmptyState
              variant="plain"
              title={gt("Sign in to Friday Cloud")}
              detail={gt(
                "Sign in to chat with Friday, use voice mode, and read your Mac's context.",
              )}
              actionLabel={gt("Sign in")}
              onAction={() => nav.navigate("SettingsFridayAccount")}
            />
          </View>
        </View>
      ) : (
        <View className="flex-1">
          {snapshot.failure ? (
            <View className="px-4 pt-2" style={{ marginTop: contentTopInset }}>
              <Notice tone="danger" icon="exclamationmark.triangle" message={snapshot.failure} />
            </View>
          ) : null}

          {snapshot.chat.messages.length === 0 ? (
            <ScrollView
              contentContainerClassName="flex-grow items-center justify-center gap-5 px-6 pb-8"
              style={{ paddingTop: contentTopInset }}
              keyboardShouldPersistTaps="handled"
            >
              <FridayMark size={52} />
              <Text className="text-2xl font-t3-bold text-foreground">{gt("Friday")}</Text>
              <Text className="text-center text-sm text-foreground-muted">
                {gt("Your Mac's memory, on your phone.")}
              </Text>
              <View className="w-full max-w-[360px] gap-2">
                {SUGGESTIONS.map((suggestion) => {
                  const prompt = messages(suggestion);
                  return (
                    <Pressable
                      key={suggestion}
                      accessibilityRole="button"
                      onPress={() => engine.send(prompt)}
                      className="rounded-2xl border border-border bg-grouped-card px-4 py-3 active:opacity-70"
                    >
                      <Text className="text-sm text-foreground">{prompt}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          ) : (
            // oxlint-disable-next-line t3code/require-registered-list-scroll -- NativeScrollView is passed through the iOS-only spread below; the prop rejects undefined.
            <KeyboardAwareLegendList
              {...(Platform.OS === "ios" ? { ScrollViewComponent: NativeScrollView } : {})}
              ref={listRef}
              data={[...snapshot.chat.messages]}
              keyExtractor={(item) => item.id}
              estimatedItemSize={96}
              maintainScrollAtEnd
              maintainScrollAtEndThreshold={0.2}
              style={{ flex: 1 }}
              contentInsetAdjustmentBehavior="never"
              ListHeaderComponent={<View style={{ height: contentTopInset + 8 }} />}
              contentContainerStyle={{ paddingBottom: 16 }}
              renderItem={({ item }) => (
                <MessageRow
                  message={item}
                  isStreaming={snapshot.replying && snapshot.replyID === item.id}
                  activeAction={snapshot.action}
                />
              )}
            />
          )}

          {snapshot.pendingQuestion ? (
            <PendingQuestionCard
              pending={snapshot.pendingQuestion}
              onSubmit={(answers, text) => engine.submitQuestionAnswer(answers, text)}
              onCancel={() => engine.cancelQuestion()}
            />
          ) : null}

          <View
            className="px-3"
            style={{
              paddingBottom:
                keyboardHeight > 0
                  ? keyboardHeight + COMPOSER_BOTTOM_GUTTER
                  : bottomInset + COMPOSER_BOTTOM_GUTTER,
            }}
          >
            <ComposerSurface
              style={{
                borderRadius: composerChrome.borderRadius,
                borderCurve: "continuous",
                paddingHorizontal: 8,
                paddingVertical: composerChrome.paddingVertical,
              }}
            >
              <Animated.View
                onLayout={compact.onRowLayout}
                style={[compact.containerStyle, { justifyContent: "flex-end" }]}
              >
                <Animated.View style={compact.editorStyle}>
                  <NativeComposerEditor
                    {...compact.editorProps}
                    value={draft}
                    onChangeText={setDraft}
                    placeholder={gt("Ask Friday…")}
                    textStyle={editorTextStyle}
                    onSubmit={handleSend}
                  />
                </Animated.View>

                <View className="flex-row items-center justify-between gap-1">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Toggle chat mode")}
                    onPress={() =>
                      engine.setMode(snapshot.mode === "thinking" ? "fast" : "thinking")
                    }
                    className="h-9 flex-row items-center gap-1 rounded-full bg-subtle px-2.5 active:opacity-70"
                  >
                    <SymbolView
                      name={snapshot.mode === "thinking" ? "brain" : "bolt.circle"}
                      size={13}
                      tintColorClassName="accent-primary-text"
                    />
                    <Text className="text-xs font-t3-medium text-foreground">
                      {snapshot.mode === "thinking" ? gt("Thinking") : gt("Fast")}
                    </Text>
                  </Pressable>

                  <View
                    pointerEvents="none"
                    onLayout={compact.onEditorLayout}
                    style={{ flex: 1, height: 36 }}
                  />

                  <View className="flex-row items-center gap-1">
                    {draft.trim().length === 0 && !snapshot.replying ? (
                      <IconButton
                        accessibilityLabel={gt("Voice mode")}
                        icon="mic"
                        variant="tonal"
                        onPress={() => nav.navigate("FridayVoice")}
                      />
                    ) : null}
                    {snapshot.replying ? (
                      <IconButton
                        accessibilityLabel={gt("Stop")}
                        icon="stop.fill"
                        variant="danger"
                        onPress={() => engine.stop()}
                      />
                    ) : (
                      <IconButton
                        accessibilityLabel={gt("Send")}
                        icon="arrow.up"
                        variant="primary"
                        disabled={draft.trim().length === 0}
                        onPress={handleSend}
                      />
                    )}
                  </View>
                </View>
              </Animated.View>
            </ComposerSurface>
          </View>
        </View>
      )}

      <Modal
        visible={historyOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setHistoryOpen(false)}
      >
        <Sheet title={gt("Friday Chats")} onClose={() => setHistoryOpen(false)}>
          <View className="flex-1 bg-screen px-4 pt-2">
            <View className="mb-3 flex-row items-center gap-2">
              <SearchField
                inputRef={searchInputRef}
                autoFocus={false}
                accessibilityLabel={gt("Search chats")}
                clearAccessibilityLabel={gt("Clear search")}
                placeholder={gt("Search chats")}
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
            </View>
            <ScrollView className="flex-1" contentContainerClassName="gap-2 pb-10">
              {searchQuery.trim().length > 0 ? (
                searchHits.length === 0 ? (
                  <EmptyState
                    variant="plain"
                    title={gt("No matching chats")}
                    detail={gt("Try a different search term.")}
                  />
                ) : (
                  searchHits.map((hit) => (
                    <ListRow
                      key={hit.id}
                      icon="bubble.left"
                      label={hit.title || gt("Untitled chat")}
                      description={hit.excerpt}
                      onPress={() => {
                        setHistoryOpen(false);
                        void engine.open(hit.chat);
                      }}
                    />
                  ))
                )
              ) : snapshot.summaries.length === 0 ? (
                <EmptyState
                  variant="plain"
                  title={gt("No chats yet")}
                  detail={gt("Start a conversation with Friday and it will appear here.")}
                />
              ) : (
                snapshot.summaries.map((item) => (
                  <ListRow
                    key={item.id}
                    icon={item.pinned ? "pin" : "bubble.left"}
                    label={item.title || gt("Untitled chat")}
                    selected={item.id === snapshot.chat.id}
                    onPress={() => {
                      setHistoryOpen(false);
                      void engine.open(item.id);
                    }}
                  />
                ))
              )}
            </ScrollView>
          </View>
        </Sheet>
      </Modal>
    </View>
  );
}
