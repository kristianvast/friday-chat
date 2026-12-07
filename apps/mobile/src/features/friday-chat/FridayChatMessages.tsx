import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useThreadOutboxMessages } from "../../state/use-thread-outbox";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { CollapsibleUserMessageBody } from "../threads/CollapsibleUserMessageBody";
import type {
  ChatAgentDispatch,
  ChatMessage,
  ChatQuestionAnswer,
  PendingChatQuestion,
} from "./chatTypes";
import { DrawerHorizontalScrollGuard } from "./FridayDrawerContainer";
import { FridayEyeCapsule } from "./FridayEyeCapsule";
import { SavedAttachment } from "./SavedAttachment";
import {
  dotoTextStyle,
  FRIDAY_ISLAND_RADIUS,
  FRIDAY_ISLAND_SPACE,
  useFridayDotoFont,
  useFridayIslandColors,
} from "./fridayIslandTheme";

export function FridayEmptyChatState(props: {
  readonly waitlisted: boolean;
  readonly draftLength: number;
  readonly composerFocused: boolean;
}) {
  const gt = useGT();
  const colors = useFridayIslandColors();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const dotoLoaded = useFridayDotoFont();
  const isTyping = props.draftLength > 0 || props.composerFocused;
  const lookX = !isTyping
    ? 0
    : props.draftLength === 0
      ? 0
      : -0.42 + ((props.draftLength % 42) / 42) * 0.84;
  const lookY = isTyping ? 0.82 : 0;

  return (
    <View className="flex-1 items-center justify-center px-6">
      <View className="items-center justify-center" style={{ width: 210, height: 112 }}>
        <Svg width={210} height={210} style={{ position: "absolute" }} pointerEvents="none">
          <Defs>
            <RadialGradient id="emptyHalo" cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={colors.accent} stopOpacity={isDark ? 0.22 : 0.14} />
              <Stop offset="45%" stopColor={colors.accent} stopOpacity={isDark ? 0.07 : 0.04} />
              <Stop offset="100%" stopColor={colors.accent} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={105} cy={105} r={105} fill="url(#emptyHalo)" />
        </Svg>
        <FridayEyeCapsule
          width={96}
          height={60}
          paddingHorizontal={14}
          paddingVertical={8}
          gaze={{ x: lookX, y: lookY }}
          glow
        />
      </View>

      <Text
        style={[
          dotoTextStyle(dotoLoaded, 26, "800"),
          {
            color: colors.inkPrimary,
            textAlign: "center",
            marginTop: 12,
          },
        ]}
      >
        {props.waitlisted ? gt("You're on the list") : gt("What can I help with?")}
      </Text>

      {props.waitlisted ? (
        <Text
          style={{
            color: colors.inkSecondary,
            fontSize: 14,
            lineHeight: 20,
            textAlign: "center",
            marginTop: 8,
            paddingHorizontal: 16,
          }}
        >
          {gt("We'll email you when Friday Cloud opens for your account.")}
        </Text>
      ) : null}
    </View>
  );
}

function AgentDispatchChip(props: {
  readonly dispatch: ChatAgentDispatch;
  readonly onOpenThread: (dispatch: ChatAgentDispatch) => void;
}) {
  const gt = useGT();
  const colors = useFridayIslandColors();
  const outboxByThreadKey = useThreadOutboxMessages();

  const isQueued = useMemo(() => {
    if (!props.dispatch.environmentId || !props.dispatch.threadId) {
      return true;
    }
    const key = scopedThreadKey(
      EnvironmentId.make(props.dispatch.environmentId),
      ThreadId.make(props.dispatch.threadId),
    );
    const queue = outboxByThreadKey[key];
    if (!queue || queue.length === 0) {
      return false;
    }
    if (!props.dispatch.messageId) return true;
    return queue.some((item) => String(item.messageId) === props.dispatch.messageId);
  }, [outboxByThreadKey, props.dispatch]);

  const statusLabel = isQueued ? gt("Queued") : gt("Sent to Mac");
  const modeLabel =
    props.dispatch.mode === "casual"
      ? gt("Casual", { $context: "agent mode for quick, small jobs" })
      : gt("Complex", { $context: "agent mode for big, long jobs" });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${modeLabel} ${statusLabel}`}
      onPress={() => props.onOpenThread(props.dispatch)}
      style={({ pressed }) => ({
        marginTop: 6,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 11,
        paddingVertical: 6,
        minHeight: 32,
        borderRadius: FRIDAY_ISLAND_RADIUS.pill,
        backgroundColor: isQueued ? colors.amberSoft : colors.accentSoft,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: isQueued ? colors.amberBorder : colors.hairlineStrong,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <SymbolView
        name={isQueued ? "clock" : "desktopcomputer"}
        size={12}
        tintColor={isQueued ? colors.amber : colors.accent}
      />
      <Text
        style={{
          color: isQueued ? colors.amber : colors.accent,
          fontSize: 12,
          fontWeight: "700",
        }}
      >
        {statusLabel}
      </Text>
      <Text style={{ color: colors.inkSecondary, fontSize: 12 }}>{modeLabel}</Text>
      <SymbolView name="chevron.right" size={10} tintColor={colors.inkSecondary} />
    </Pressable>
  );
}

function ThoughtDisclosure(props: {
  readonly thought: string;
  readonly seconds?: number | undefined;
}) {
  const gt = useGT();
  const colors = useFridayIslandColors();
  const [open, setOpen] = useState(false);
  const label =
    props.seconds !== undefined
      ? gt("Thought for {seconds}s", { seconds: Math.max(1, Math.round(props.seconds)) })
      : gt("Thinking");
  return (
    <View
      style={{
        marginBottom: 8,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.hairline,
        backgroundColor: colors.surfaceSubtle,
        paddingHorizontal: 12,
        paddingVertical: 8,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen((v) => !v)}
        className="flex-row items-center justify-between"
      >
        <View className="flex-row items-center gap-2">
          <SymbolView name="brain" size={13} tintColor={colors.accent} />
          <Text style={{ color: colors.inkSecondary, fontSize: 12, fontWeight: "600" }}>
            {label}
          </Text>
        </View>
        <SymbolView
          name={open ? "chevron.up" : "chevron.down"}
          size={12}
          tintColor={colors.inkMuted}
        />
      </Pressable>
      {open ? (
        <Text
          selectable
          style={{
            marginTop: 8,
            color: colors.inkSecondary,
            fontSize: 12,
            lineHeight: 18,
          }}
        >
          {props.thought}
        </Text>
      ) : null}
    </View>
  );
}

export function FridayPendingQuestionCard(props: {
  readonly pending: PendingChatQuestion;
  readonly onSubmit: (answers: Record<string, ChatQuestionAnswer>, text: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const colors = useFridayIslandColors();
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
    const trimmedNote = note.trim();
    const answers: Record<string, ChatQuestionAnswer> = {};
    for (const q of props.pending.questions) {
      answers[q.id] = {
        selected: selected[q.id] ?? [],
        text: trimmedNote,
      };
    }
    props.onSubmit(answers, trimmedNote);
  };

  return (
    <View
      style={{
        marginHorizontal: 16,
        marginBottom: 10,
        borderRadius: FRIDAY_ISLAND_RADIUS.card,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.hairlineStrong,
        backgroundColor: colors.glassProminent,
        padding: 14,
      }}
    >
      {props.pending.title ? (
        <Text
          style={{
            marginBottom: 8,
            color: colors.inkPrimary,
            fontSize: 15,
            fontWeight: "700",
          }}
        >
          {props.pending.title}
        </Text>
      ) : null}
      {props.pending.questions.map((q) => {
        const picked = selected[q.id] ?? [];
        return (
          <View key={q.id} style={{ marginBottom: 10, gap: 6 }}>
            <Text style={{ color: colors.inkPrimary, fontSize: 14, fontWeight: "500" }}>
              {q.question}
            </Text>
            <View style={{ gap: 6 }}>
              {q.options.map((opt) => {
                const active = picked.includes(opt.label);
                return (
                  <Pressable
                    key={opt.label}
                    accessibilityRole="button"
                    onPress={() => toggleOption(q.id, opt.label, q.multiSelect)}
                    style={{
                      borderRadius: 12,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: active ? colors.accent : colors.hairline,
                      backgroundColor: active ? colors.accentSoft : colors.surfaceSubtle,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                    }}
                  >
                    <Text
                      style={{
                        color: colors.inkPrimary,
                        fontSize: 14,
                        fontWeight: "600",
                      }}
                    >
                      {opt.label}
                    </Text>
                    {opt.description ? (
                      <Text
                        style={{
                          color: colors.inkSecondary,
                          fontSize: 12,
                          marginTop: 2,
                        }}
                      >
                        {opt.description}
                      </Text>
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
        placeholderTextColor={colors.inkMuted}
        selectionColor={colors.accent}
        style={{
          marginBottom: 10,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.surface,
          paddingHorizontal: 12,
          paddingVertical: 9,
          color: colors.inkPrimary,
          fontSize: 14,
        }}
      />
      <View className="flex-row justify-end" style={{ gap: FRIDAY_ISLAND_SPACE.sm }}>
        <Pressable
          accessibilityRole="button"
          onPress={props.onCancel}
          style={{
            paddingHorizontal: 14,
            paddingVertical: 8,
            borderRadius: FRIDAY_ISLAND_RADIUS.pill,
            backgroundColor: colors.surfaceSubtle,
          }}
        >
          <Text style={{ color: colors.inkSecondary, fontSize: 14, fontWeight: "600" }}>
            {gt("Skip")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={handleSubmit}
          style={{
            paddingHorizontal: 16,
            paddingVertical: 8,
            borderRadius: FRIDAY_ISLAND_RADIUS.pill,
            backgroundColor: colors.accent,
          }}
        >
          <Text style={{ color: colors.onAccent, fontSize: 14, fontWeight: "700" }}>
            {gt("Answer")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function FridayMessageRow(props: {
  readonly message: ChatMessage;
  readonly isStreaming: boolean;
  readonly activeAction: string;
  readonly onOpenAgentThread: (dispatch: ChatAgentDispatch) => void;
}) {
  const gt = useGT();
  const colors = useFridayIslandColors();
  const [expanded, setExpanded] = useState(false);
  const baseMarkdownStyles = useMarkdownPreviewStyles();

  const islandMarkdownStyle = useMemo(
    () => ({
      ...baseMarkdownStyles.nativeTextStyle,
      color: colors.inkPrimary,
      strongColor: colors.inkPrimary,
      mutedColor: colors.inkSecondary,
      linkColor: colors.accent,
      inlineCodeColor: colors.accent,
      codeColor: colors.inkPrimary,
      codeBackgroundColor: colors.surface,
      codeBlockBackgroundColor: colors.surface,
      fileTextColor: colors.inkPrimary,
      quoteMarkerColor: colors.accent,
      dividerColor: colors.hairline,
    }),
    [baseMarkdownStyles.nativeTextStyle, colors],
  );

  if (props.message.role === "user") {
    return (
      <View className="items-end px-4 py-2">
        <View
          style={{
            maxWidth: "85%",
            borderRadius: FRIDAY_ISLAND_RADIUS.bubble,
            borderCurve: "continuous",
            backgroundColor: colors.userBubble,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.hairline,
            paddingHorizontal: 15,
            paddingVertical: 10,
          }}
        >
          {props.message.images.length > 0 ? (
            <View className="mb-2 flex-row flex-wrap gap-2">
              {props.message.images.map((b64, idx) => (
                <Image
                  // oxlint-disable-next-line react/no-array-index-key -- a message's images only grow, so position is the identity
                  key={`${props.message.id}-img-${idx}`}
                  source={{ uri: `data:image/jpeg;base64,${b64}` }}
                  style={{ width: 120, height: 120, borderRadius: 12 }}
                />
              ))}
            </View>
          ) : null}
          {props.message.files.length > 0 ? (
            <View className="mb-2 flex-row flex-wrap gap-2">
              {props.message.files.map((file) => (
                <SavedAttachment
                  key={file.id}
                  id={file.id}
                  name={file.name}
                  mime={file.mime}
                  data={file.data}
                  thumbnail={120}
                  chipStyle={{ backgroundColor: colors.surfaceSubtle }}
                  tint={colors.accent}
                  labelColor={colors.inkSecondary}
                />
              ))}
            </View>
          ) : null}
          {props.message.text.length > 0 ? (
            <CollapsibleUserMessageBody
              collapsible
              expanded={expanded}
              onToggle={() => setExpanded((v) => !v)}
              bubbleColor={colors.userBubble}
            >
              <Text
                selectable
                style={{
                  color: colors.inkPrimary,
                  fontSize: 16,
                  lineHeight: 22,
                }}
              >
                {props.message.text}
              </Text>
            </CollapsibleUserMessageBody>
          ) : null}
        </View>
        {props.message.agentDispatch ? (
          <AgentDispatchChip
            dispatch={props.message.agentDispatch}
            onOpenThread={props.onOpenAgentThread}
          />
        ) : null}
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
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                borderRadius: FRIDAY_ISLAND_RADIUS.pill,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.hairline,
                backgroundColor: colors.surfaceSubtle,
                paddingHorizontal: 10,
                paddingVertical: 4,
              }}
            >
              {props.isStreaming && props.activeAction === act ? (
                <AppActivityIndicator size="small" color={colors.accent} />
              ) : (
                <SymbolView name="checkmark.circle.fill" size={12} tintColor={colors.accent} />
              )}
              <Text
                style={{
                  color: colors.inkSecondary,
                  fontSize: 12,
                  fontWeight: "500",
                }}
              >
                {act}
              </Text>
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
          textStyle={islandMarkdownStyle}
          onLinkPress={(href) => {
            void tryOpenWebLink(href);
          }}
        />
      ) : props.isStreaming ? (
        <View className="flex-row items-center gap-2 py-2">
          <AppActivityIndicator size="small" color={colors.accent} />
          <Text style={{ color: colors.inkSecondary, fontSize: 14 }}>
            {props.activeAction || gt("Thinking…")}
          </Text>
        </View>
      ) : null}

      {props.message.images.length > 0 ? (
        <View className="mt-2 gap-2">
          {props.message.images.map((b64, idx) => (
            <Image
              // oxlint-disable-next-line react/no-array-index-key -- a message's images only grow, so position is the identity
              key={`${props.message.id}-gen-${idx}`}
              source={{ uri: `data:image/jpeg;base64,${b64}` }}
              style={{ width: 240, height: 240, borderRadius: 14 }}
            />
          ))}
        </View>
      ) : null}

      {props.message.files.length > 0 ? (
        <View className="mt-2 flex-row flex-wrap gap-2">
          {props.message.files.map((file) => (
            <SavedAttachment
              key={file.id}
              id={file.id}
              name={file.name}
              mime={file.mime}
              data={file.data}
              thumbnail={240}
              chipStyle={{
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.hairline,
                backgroundColor: colors.surfaceSubtle,
              }}
              tint={colors.accent}
              labelColor={colors.inkSecondary}
            />
          ))}
        </View>
      ) : null}

      {props.message.sources.length > 0 ? (
        <DrawerHorizontalScrollGuard>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-2">
            <View className="flex-row gap-2">
              {props.message.sources.map((src) => (
                <Pressable
                  key={src.url}
                  accessibilityRole="link"
                  onPress={() => {
                    void tryOpenWebLink(src.url);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    borderRadius: FRIDAY_ISLAND_RADIUS.pill,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.hairline,
                    backgroundColor: colors.surfaceSubtle,
                    paddingHorizontal: 11,
                    paddingVertical: 5,
                  }}
                >
                  <SymbolView name="link" size={11} tintColor={colors.accent} />
                  <Text
                    numberOfLines={1}
                    style={{
                      maxWidth: 180,
                      color: colors.inkSecondary,
                      fontSize: 12,
                    }}
                  >
                    {src.site || src.title}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </DrawerHorizontalScrollGuard>
      ) : null}
    </View>
  );
}
