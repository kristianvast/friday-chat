import { HStack, Image, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
  strikethrough,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

export interface TodayWidgetItem {
  readonly id: string;
  readonly text: string;
  readonly done: boolean;
}

export interface TodayWidgetText {
  readonly title: string;
  readonly signedOut: string;
  readonly unavailable: string;
  readonly empty: string;
}

export interface TodayWidgetProps {
  readonly state: "items" | "signedOut" | "unavailable";
  readonly items: ReadonlyArray<TodayWidgetItem>;
  readonly text?: TodayWidgetText;
}

export function TodayWidget(
  publishedProps: Partial<TodayWidgetProps> | undefined,
  environment: WidgetEnvironment,
) {
  "widget";
  const props = publishedProps ?? {};
  const state = props.state ?? "unavailable";
  const items = props.items ?? [];
  const title = props.text?.title ?? "Today";
  const signedOutMessage =
    props.text?.signedOut ?? "Sign in to Friday on this iPhone to see your Today list.";
  const unavailableMessage = props.text?.unavailable ?? "Open Friday to load your Today list.";
  const emptyMessage = props.text?.empty ?? "Nothing on Today.";
  const small = environment.widgetFamily === "systemSmall";
  const isLight = environment.colorScheme === "light";
  const primaryForeground = { type: "hierarchical", style: "primary" } as const;
  const secondaryForeground = { type: "hierarchical", style: "secondary" } as const;
  const accent = isLight ? "#059669" : "#34d399";
  const background = isLight ? "#ffffff" : "#1c1c1e";

  const visible = items.slice(0, small ? 4 : 3);

  return (
    <HStack
      alignment="top"
      spacing={12}
      modifiers={[
        containerBackground(background, "widget"),
        widgetURL("friday://context?tab=today"),
      ]}
    >
      <VStack alignment="leading" spacing={6}>
        <Text modifiers={[font({ weight: "semibold", size: 15 }), foregroundStyle(accent)]}>
          {title}
        </Text>
        {state === "signedOut" ? (
          <Text
            modifiers={[font({ size: 12 }), foregroundStyle(secondaryForeground), lineLimit(3)]}
          >
            {signedOutMessage}
          </Text>
        ) : state === "unavailable" ? (
          <Text
            modifiers={[font({ size: 12 }), foregroundStyle(secondaryForeground), lineLimit(3)]}
          >
            {unavailableMessage}
          </Text>
        ) : visible.length === 0 ? (
          <Text modifiers={[font({ size: 12 }), foregroundStyle(secondaryForeground)]}>
            {emptyMessage}
          </Text>
        ) : (
          <VStack alignment="leading" spacing={5}>
            {visible.map((item) => (
              <HStack key={item.id} alignment="top" spacing={6}>
                <Image
                  systemName={item.done ? "checkmark.circle.fill" : "circle"}
                  modifiers={[
                    font({ size: 12 }),
                    foregroundStyle(item.done ? secondaryForeground : accent),
                  ]}
                />
                <Text
                  modifiers={[
                    font({ size: 12 }),
                    foregroundStyle(item.done ? secondaryForeground : primaryForeground),
                    lineLimit(small ? 2 : 1),
                    ...(item.done ? [strikethrough({ isActive: true, pattern: "solid" })] : []),
                  ]}
                >
                  {item.text}
                </Text>
              </HStack>
            ))}
          </VStack>
        )}
        <Spacer minLength={0} />
      </VStack>
      <Spacer minLength={0} />
      {small ? null : (
        <VStack
          alignment="center"
          modifiers={[
            frame({ width: 48, height: 48 }),
            padding({ all: 10 }),
            widgetURL("friday://ask"),
          ]}
        >
          <Image
            systemName="bubble.left.fill"
            modifiers={[font({ size: 20 }), foregroundStyle(accent)]}
          />
        </VStack>
      )}
    </HStack>
  );
}

export default createWidget<Partial<TodayWidgetProps>>("TodayWidget", TodayWidget);
