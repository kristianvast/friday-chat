import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { PendingUserInput } from "../../lib/threadActivity";

const harness = vi.hoisted(() => ({
  navigate: [] as Array<[string, object | undefined]>,
  openedUrls: [] as string[],
}));

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: Children) => <div>{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children, onPress }: Children & { onPress?: () => void }) => (
    <div onClick={onPress}>{children}</div>
  ),
}));
vi.mock("react-native-reanimated", () => {
  const animation = { duration: () => ({ easing: () => ({}) }) };
  return {
    default: { View: ({ children }: Children) => <div>{children}</div> },
    Easing: { out: () => () => 0, cubic: () => 0 },
    FadeInUp: animation,
    FadeOutDown: animation,
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: number) => ({ value, set: () => {} }),
  };
});
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
  AppTextInput: (props: { placeholder?: string; onChangeText?: (value: string) => void }) => (
    <input
      aria-label={props.placeholder}
      placeholder={props.placeholder}
      onChange={(event) => props.onChangeText?.(event.target.value)}
    />
  ),
}));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: () => null }));
vi.mock("./AgentEyes", () => ({ AgentEyes: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("./QuestionAttachments", () => ({ QuestionAttachments: () => null }));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { markdown: string; onLinkPress?: (href: string) => void }) => (
    <p>
      {[...props.markdown.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map(([, label, href]) => (
        <button key={href} type="button" onClick={() => props.onLinkPress?.(href!)}>
          {label}
        </button>
      ))}
    </p>
  ),
}));
vi.mock("../../state/entities", () => ({
  useLiveThreadLinkLabels: (markdown: string) => markdown,
}));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: () => async (url: string) => {
    harness.openedUrls.push(url);
    return true;
  },
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: (name: string, params?: object) => harness.navigate.push([name, params]),
  }),
}));

import { PendingUserInputCard } from "./PendingUserInputCard";

function setup(questionMarkdown: string) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.navigate = [];
  harness.openedUrls = [];

  const pendingUserInput = {
    requestId: "request-1" as RuntimeRequestId,
    responseCapability: "resumable",
    questions: [
      {
        id: "question-1",
        header: "Review",
        question: questionMarkdown,
        options: [],
        allowCustomAnswer: false,
      },
    ],
  } as unknown as PendingUserInput;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <PendingUserInputCard
        environmentId={"env-1" as EnvironmentId}
        threadId={"thread-1" as ThreadId}
        workspaceRoot="/repo"
        canOperateThread
        pendingUserInput={pendingUserInput}
        maxHeight={{ value: 600 } as never}
        cardProgress={{ value: 1, set: () => {} } as never}
        cardCoverage={{ value: 0, set: () => {} } as never}
        collapsed={false}
        onToggleCollapsed={() => {}}
        drafts={{}}
        answers={null}
        respondingUserInputId={null}
        onSelectOption={() => {}}
        onChangeCustomAnswer={() => {}}
        onSubmit={async () => {}}
        onDismiss={async () => {}}
      />,
    ),
  );
  return {
    async pressLink(label: string) {
      const link = [...container.querySelectorAll("button")].find(
        (button) => button.textContent === label,
      );
      if (!link) throw new Error(`No link labelled ${label}`);
      await act(async () => link.click());
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("opens a workspace file link in a question in the thread's file viewer", async () => {
  using screen = setup("Should I update [probe.md](docs/probe.md:12)?");

  await screen.pressLink("probe.md");

  expect(harness.openedUrls).toEqual([]);
  expect(harness.navigate).toEqual([
    [
      "ThreadFile",
      { environmentId: "env-1", threadId: "thread-1", path: ["docs", "probe.md"], line: "12" },
    ],
  ]);
});

it("renders the review step with skipped rows, jump-back, comment input, and submit gating", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onChangeQuestionIndex = vi.fn();
  const onChangeComment = vi.fn();
  const onSubmit = vi.fn(async () => {});
  const pendingUserInput = {
    requestId: "request-review" as RuntimeRequestId,
    responseCapability: "live",
    supportsFeedback: true,
    questions: [
      {
        id: "q1",
        header: "Target",
        question: "Which surface?",
        options: [{ label: "Web", description: "Web" }],
        multiSelect: false,
      },
      {
        id: "q2",
        header: "Style",
        question: "Preferred style?",
        options: [{ label: "Compact", description: "Compact" }],
        multiSelect: false,
      },
    ],
  } as unknown as PendingUserInput;

  const container = document.createElement("div");
  const root = createRoot(container);
  const renderCard = (overrides?: {
    answers?: Record<string, string | ReadonlyArray<string>> | null;
    comment?: string;
  }) => {
    act(() =>
      root.render(
        <PendingUserInputCard
          environmentId={"env-1" as EnvironmentId}
          threadId={"thread-1" as ThreadId}
          workspaceRoot="/repo"
          canOperateThread
          pendingUserInput={pendingUserInput}
          maxHeight={{ value: 600 } as never}
          cardProgress={{ value: 1, set: () => {} } as never}
          cardCoverage={{ value: 0, set: () => {} } as never}
          collapsed={false}
          onToggleCollapsed={() => {}}
          drafts={{ q1: { selectedOptionValues: ["Web"] } }}
          answers={overrides?.answers ?? { q1: "Web" }}
          comment={overrides?.comment ?? ""}
          questionIndex={2}
          respondingUserInputId={null}
          onSelectOption={() => {}}
          onChangeCustomAnswer={() => {}}
          onChangeComment={onChangeComment}
          onChangeQuestionIndex={onChangeQuestionIndex}
          onSubmit={onSubmit}
          onDismiss={async () => {}}
        />,
      ),
    );
  };

  renderCard();
  expect(container.textContent).toContain("Review");
  expect(container.textContent).toContain("Target");
  expect(container.textContent).toContain("Web");
  expect(container.textContent).toContain("Style");
  expect(container.textContent).toContain("Skipped");

  const submitButton = () =>
    [...container.querySelectorAll("button")].find((button) => button.textContent === "Submit")!;
  expect(submitButton().disabled).toBe(false);

  const styleRow = [...container.querySelectorAll("div")].find(
    (div) => div.textContent === "StyleSkipped",
  );
  await act(async () => styleRow?.click());
  expect(onChangeQuestionIndex).toHaveBeenCalledWith("request-review", 1);

  renderCard({ answers: {}, comment: "" });
  expect(submitButton().disabled).toBe(true);

  renderCard({ answers: {}, comment: "Just a comment" });
  expect(submitButton().disabled).toBe(false);
  await act(async () => submitButton().click());
  expect(onSubmit).toHaveBeenCalledTimes(1);

  act(() => root.unmount());
});
