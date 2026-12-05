import { Button } from "../../components/ui/Button";
import { QuestionAttachments } from "./QuestionAttachments";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@t3tools/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { Plural, T, useGT, Var } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  View,
  type LayoutChangeEvent,
  type TextInputInstance,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AgentEyes } from "./AgentEyes";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { useLiveThreadLinkLabels } from "../../state/entities";
import {
  formatPendingUserInputAnswerSummary,
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { PendingUserInput } from "../../lib/threadActivity";

export interface PendingUserInputCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopThread?: () => void;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly comment?: string;
  readonly questionIndex?: number;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onChangeComment?: (requestId: RuntimeRequestId, comment: string) => void;
  readonly onChangeQuestionIndex?: (requestId: RuntimeRequestId, questionIndex: number) => void;
  readonly onSubmit: () => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
}

function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(props.workspaceRoot, link.path);
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path,
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={styles.nativeTextStyle}
      writingDirection={markdownProseDirection(markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks={props.preserveSoftBreaks}
    />
  );
}

const LOOK_AT_OPTIONS = { x: 0, y: 0.7 };

function ReviewCommentInput(props: {
  readonly disabled: boolean;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onInputFocusChange?: ((focused: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const inputRef = useRef<TextInputInstance>(null);
  const focusedRef = useRef(false);
  const onInputFocusChange = props.onInputFocusChange;
  const [initialText] = useState(props.value);
  const nativeText = useRef(props.value);
  const releaseFocus = useEffectEvent(() => {
    if (focusedRef.current) onInputFocusChange?.(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases keyboard ownership on unmount, since an unmounted native input never emits blur
  useEffect(() => () => releaseFocus(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the uncontrolled native input when the comment draft resets
  useEffect(() => {
    if (props.value !== "" || nativeText.current === "") return;
    nativeText.current = "";
    inputRef.current?.clear();
  }, [props.value]);
  return (
    <TextInput
      ref={inputRef}
      defaultValue={initialText}
      editable={!props.disabled}
      onChangeText={(text) => {
        nativeText.current = text;
        props.onChangeText(text);
      }}
      onFocus={() => {
        focusedRef.current = true;
        onInputFocusChange?.(true);
      }}
      onBlur={() => {
        focusedRef.current = false;
        onInputFocusChange?.(false);
      }}
      placeholder={gt("Add a comment (optional)")}
      className="min-h-[54px] rounded-2xl border border-input-border bg-input px-3.5 py-3 font-sans text-base text-foreground"
    />
  );
}

export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const questionCount = props.pendingUserInput.questions.length;
  const hasReviewStep = props.pendingUserInput.supportsFeedback === true && questionCount > 0;
  const stepIndex = hasReviewStep
    ? Math.max(0, Math.min(props.questionIndex ?? 0, questionCount))
    : 0;
  const isReviewStep = hasReviewStep && stepIndex === questionCount;
  const activeQuestion = isReviewStep
    ? null
    : (props.pendingUserInput.questions[stepIndex] ?? null);
  const comment = props.comment ?? "";
  const canSubmitReview =
    props.answers !== null && (Object.keys(props.answers).length > 0 || comment.trim().length > 0);
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === props.pendingUserInput.requestId;
  const responseDisabled = !canRespond || isResponding;
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeQuestionId = activeQuestion?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the single-select auto-advance timer when the active question changes or the card unmounts
  useEffect(() => {
    const clearAutoAdvance = () => {
      if (autoAdvanceTimerRef.current !== null) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    };
    if (responseDisabled || activeQuestionId === undefined) clearAutoAdvance();
    return clearAutoAdvance;
  }, [activeQuestionId, responseDisabled]);
  const handleSelectOption = (question: ThreadUserInputQuestion, optionValue: string) => {
    props.onSelectOption(props.pendingUserInput.requestId, question, optionValue);
    if (!hasReviewStep || question.multiSelect || responseDisabled) return;
    if (autoAdvanceTimerRef.current !== null) {
      clearTimeout(autoAdvanceTimerRef.current);
    }
    const nextStep = Math.min(stepIndex + 1, questionCount);
    const requestId = props.pendingUserInput.requestId;
    autoAdvanceTimerRef.current = setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      props.onChangeQuestionIndex?.(requestId, nextStep);
    }, 200);
  };
  const setDirection = markdownProseDirection(
    props.pendingUserInput.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );

  const { cardCoverage, cardProgress, maxHeight } = props;
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const notifyCoverage = () => {
    // The card resizes with the keyboard every frame, so easing each sample would leave the
    // feed inset and floating controls trailing it.
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  };
  const handleBarLayout = (event: LayoutChangeEvent) => {
    barHeightRef.current = event.nativeEvent.layout.height;
    notifyCoverage();
  };
  const handleCardLayout = (event: LayoutChangeEvent) => {
    cardHeightRef.current = event.nativeEvent.layout.height;
    cardHeight.set(event.nativeEvent.layout.height);
    notifyCoverage();
  };
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    const travel = Platform.OS === "android" ? cardCoverage.value : cardHeight.value;
    return {
      maxHeight: maxHeight.value,
      opacity:
        Platform.OS === "android"
          ? Math.min(1, (progress * cardHeight.value) / Math.max(1, cardHeight.value - travel))
          : 1,
      transform: [{ translateY: (1 - progress) * travel }],
    };
  });
  // Android hit-tests inside the parent; its height is also the space the card takes below the feed.
  const androidBoundsStyle = useAnimatedStyle(() => ({
    paddingTop: cardCoverage.value * cardProgress.value,
  }));
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const stopButton = props.onStopThread ? (
    <ControlPill
      accessibilityLabel={gt("Stop", { $context: "verb, stops the thread" })}
      icon="stop.fill"
      variant="danger"
      className="h-9 w-9"
      disabled={!props.canOperateThread}
      onPress={props.onStopThread}
    />
  ) : null;
  const bar = (
    <View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center gap-2 rounded-full border border-border bg-card-alt py-1.5 pl-4 pr-1.5"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt(
          "{count, plural, one {Expand user input, {count} question} other {Expand user input, {count} questions}}",
          { count: questionCount },
        )}
        onPress={props.onToggleCollapsed}
        className="min-h-10 flex-1 flex-row items-center gap-2 active:opacity-70"
      >
        <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
          <T>User input needed</T>
        </Text>
        <Text className="font-sans text-xs text-foreground-muted">
          <T>
            <Plural
              n={questionCount}
              one={
                <>
                  <Var>{questionCount}</Var> question
                </>
              }
              other={
                <>
                  <Var>{questionCount}</Var> questions
                </>
              }
            />
          </T>
        </Text>
        <View className="flex-1" />
        <SymbolView
          name="chevron.up"
          size={12}
          tintColorClassName={"accent-icon-subtle"}
          type="monochrome"
        />
      </Pressable>
      {stopButton}
    </View>
  );
  const renderQuestionBlock = (question: ThreadUserInputQuestion, showHeader: boolean) => {
    const draft = props.drafts[question.id];
    return (
      <View key={question.id} className="gap-2 pt-1">
        {showHeader ? (
          <View className="flex-row items-center gap-1.5">
            <AgentEyes action="watching" look={LOOK_AT_OPTIONS} />
            <Text
              className="shrink font-t3-bold text-xs uppercase tracking-[1px] text-foreground-muted"
              style={proseDirectionStyle(question.header, setDirection)}
            >
              {question.header}
            </Text>
          </View>
        ) : null}
        <QuestionText
          markdown={question.question}
          environmentId={props.environmentId}
          threadId={props.threadId}
          workspaceRoot={props.workspaceRoot}
          setDirection={setDirection}
          preserveSoftBreaks
        />
        <View className="gap-2">
          {question.options.map((option) => {
            const optionValue = option.value ?? option.label.trim();
            const selected = isPendingUserInputOptionSelected(question, draft, optionValue);
            const description =
              option.description !== option.label ? option.description : undefined;
            return (
              <View key={optionValue} className="gap-1.5">
                <Pressable
                  accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                  accessibilityState={{ checked: selected, disabled: responseDisabled }}
                  disabled={responseDisabled}
                  className={cn(
                    "min-h-12 w-full rounded-2xl border px-3.5 py-3",
                    selected ? "border-primary bg-primary/10" : "border-border bg-input",
                  )}
                  onPress={() => handleSelectOption(question, optionValue)}
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text
                      className={cn(
                        "font-t3-bold text-sm",
                        selected ? "text-foreground" : "text-foreground-secondary",
                      )}
                      style={proseDirectionStyle(option.label, setDirection)}
                    >
                      {option.label}
                    </Text>
                    {description ? (
                      <Text
                        className="font-sans text-sm leading-5 text-foreground-muted"
                        style={proseDirectionStyle(description, setDirection)}
                      >
                        {description}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
                {option.preview ? (
                  <View className="px-3.5">
                    <QuestionText
                      markdown={option.preview}
                      environmentId={props.environmentId}
                      threadId={props.threadId}
                      workspaceRoot={props.workspaceRoot}
                      setDirection={setDirection}
                      preserveSoftBreaks
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
        {question.allowCustomAnswer !== false ? (
          <QuestionAttachments
            key={`${props.pendingUserInput.requestId}:${question.id}`}
            requestId={props.pendingUserInput.requestId}
            question={question}
            questions={props.pendingUserInput.questions}
            disabled={responseDisabled}
            value={draft?.customAnswer ?? ""}
            onChangeText={(value) =>
              props.onChangeCustomAnswer(props.pendingUserInput.requestId, question.id, value)
            }
            onInputFocusChange={props.onInputFocusChange}
          />
        ) : null}
      </View>
    );
  };
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
      style={cardAnimatedStyle}
    >
      <View className="flex-row items-start gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Collapse user input")}
          onPress={props.onToggleCollapsed}
          className="flex-1 flex-row items-start gap-2"
        >
          <View className="flex-1 gap-2.5">
            <View className="flex-row items-center gap-2">
              <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
                <T>User input needed</T>
              </Text>
              {hasReviewStep && !isReviewStep && questionCount > 1 ? (
                <Text className="font-sans text-2xs text-foreground-muted tabular-nums">
                  {stepIndex + 1}/{questionCount}
                </Text>
              ) : null}
            </View>
            {hasReviewStep ? (
              isReviewStep ? (
                <Text className="font-t3-bold text-lg text-foreground">
                  {gt("Review", { $context: "heading for the question review step" })}
                </Text>
              ) : activeQuestion ? (
                <View className="flex-row items-center gap-1.5">
                  <AgentEyes action="watching" look={LOOK_AT_OPTIONS} />
                  <Text
                    className="shrink font-t3-bold text-lg text-foreground"
                    style={proseDirectionStyle(activeQuestion.header, setDirection)}
                  >
                    {activeQuestion.header}
                  </Text>
                </View>
              ) : null
            ) : (
              <Text className="font-t3-bold text-lg text-foreground">
                <T>Fill in the pending answers</T>
              </Text>
            )}
          </View>
          <View className="h-8 w-8 items-center justify-center rounded-full bg-subtle-strong">
            <SymbolView
              name="chevron.down"
              size={13}
              tintColorClassName={"accent-icon-subtle"}
              type="monochrome"
            />
          </View>
        </Pressable>
        {stopButton}
      </View>
      <ScrollView
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-2.5 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
      >
        {!canRespond ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            <T>
              The provider process for this request is no longer available. Interrupt or restart the
              run to continue.
            </T>
          </Text>
        ) : null}
        {hasReviewStep ? (
          isReviewStep ? (
            <View className="gap-2 pt-1">
              {props.pendingUserInput.questions.map((question, index) => {
                const summary = formatPendingUserInputAnswerSummary(
                  question,
                  props.answers?.[question.id],
                );
                const attachmentCount = props.drafts[question.id]?.attachmentCount ?? 0;
                const displaySummary =
                  summary === null
                    ? null
                    : summary.length > 0
                      ? summary
                      : attachmentCount > 0
                        ? gt(
                            "{count, plural, one {{count} attachment} other {{count} attachments}}",
                            { count: attachmentCount },
                          )
                        : summary;
                return (
                  <Pressable
                    key={question.id}
                    accessibilityRole="button"
                    disabled={responseDisabled}
                    className="min-h-12 w-full rounded-2xl border border-border bg-input px-3.5 py-3 active:opacity-70"
                    onPress={() =>
                      props.onChangeQuestionIndex?.(props.pendingUserInput.requestId, index)
                    }
                  >
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text
                        className="font-t3-bold text-sm text-foreground"
                        style={proseDirectionStyle(question.header, setDirection)}
                      >
                        {question.header}
                      </Text>
                      <Text
                        className={cn(
                          "font-sans text-sm leading-5",
                          displaySummary === null
                            ? "text-foreground-muted"
                            : "text-foreground-secondary",
                        )}
                        style={
                          displaySummary !== null
                            ? proseDirectionStyle(displaySummary, setDirection)
                            : undefined
                        }
                      >
                        {displaySummary ?? gt("Skipped", { $context: "question left unanswered" })}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
              <ReviewCommentInput
                key={`${props.pendingUserInput.requestId}:__review__`}
                disabled={responseDisabled}
                value={comment}
                onChangeText={(value) =>
                  props.onChangeComment?.(props.pendingUserInput.requestId, value)
                }
                onInputFocusChange={props.onInputFocusChange}
              />
            </View>
          ) : activeQuestion ? (
            renderQuestionBlock(activeQuestion, false)
          ) : null
        ) : (
          props.pendingUserInput.questions.map((question) => renderQuestionBlock(question, true))
        )}
      </ScrollView>
      {hasReviewStep ? (
        <View className="flex-row items-center gap-2">
          {stepIndex > 0 ? (
            <Button
              label={gt("Previous", { $context: "button that goes to the previous question" })}
              tone="secondary"
              disabled={responseDisabled}
              onPress={() =>
                props.onChangeQuestionIndex?.(props.pendingUserInput.requestId, stepIndex - 1)
              }
            />
          ) : null}
          <View className="flex-1">
            {isReviewStep ? (
              <Button
                label={gt("Submit", { $context: "verb, submits answers" })}
                fullWidth
                tone={canSubmitReview ? "primary" : "secondary"}
                disabled={!props.canOperateThread || responseDisabled || !canSubmitReview}
                onPress={() => void props.onSubmit()}
              />
            ) : (
              <Button
                label={
                  stepIndex === questionCount - 1
                    ? gt("Review", { $context: "button that opens the review step" })
                    : gt("Next", { $context: "button that goes to the next question" })
                }
                fullWidth
                tone="primary"
                disabled={
                  responseDisabled ||
                  (activeQuestion
                    ? props.drafts[activeQuestion.id]?.attachmentsBlocked === true
                    : false)
                }
                onPress={() =>
                  props.onChangeQuestionIndex?.(props.pendingUserInput.requestId, stepIndex + 1)
                }
              />
            )}
          </View>
        </View>
      ) : (
        <Button
          label={gt("Submit answers")}
          fullWidth
          tone={props.answers ? "primary" : "secondary"}
          disabled={!props.canOperateThread || responseDisabled || props.answers === null}
          onPress={() => void props.onSubmit()}
        />
      )}
      {props.pendingUserInput.dismissible ? (
        <Button
          label={gt("Dismiss without answering")}
          tone="text"
          disabled={isResponding}
          onPress={() => void props.onDismiss()}
        />
      ) : null}
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-tertiary">
          <T>This connection cannot submit answers.</T>
        </Text>
      ) : null}
    </Animated.View>
  );
  return (
    <Animated.View
      className="relative"
      style={Platform.OS === "android" ? androidBoundsStyle : undefined}
      onLayout={props.onLayout}
    >
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}
