import { Fragment } from "react";
import {
  Box,
  Button,
  Column,
  getMaterialColors,
  Image,
  Row,
  Spacer,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  background,
  cornerRadius,
  fillMaxHeight,
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  size,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { TodayWidgetProps } from "./TodayWidget";

export function TodayWidget(
  publishedProps: Partial<TodayWidgetProps> | undefined,
  environment: WidgetEnvironment,
) {
  "widget";
  // The widget runtime evaluates this function without the app's module scope.
  const props = publishedProps ?? {};
  const state = props.state ?? "unavailable";
  const items = props.items ?? [];
  const title = props.text?.title ?? "Today";
  const signedOutMessage = props.text?.signedOut ?? "Sign in to Friday to see your Today list.";
  const unavailableMessage = props.text?.unavailable ?? "Open Friday to load your Today list.";
  const emptyMessage = props.text?.empty ?? "Nothing on Today.";

  const isDark = environment.colorScheme === "dark";
  const material = getMaterialColors({ scheme: isDark ? "dark" : "light" });
  const colors = {
    surface: material.surface,
    onSurface: material.onSurface,
    muted: material.onSurfaceVariant,
    accent: isDark ? "#34d399" : "#059669",
    askContainer: isDark ? "#13392c" : "#d1fae5",
  };

  const widgetWidth = environment.width ?? 250;
  const widgetHeight = environment.height ?? 140;
  const compact = widgetWidth < 230;
  const pad = compact ? 12 : 14;
  const askButtonSize = 48;
  const askColumnWidth = compact ? 0 : askButtonSize + pad + 8;
  const listWidth = Math.max(80, widgetWidth - askColumnWidth);
  const textWidth = Math.max(60, listWidth - (compact ? pad * 2 : pad + 8) - 20);
  const bodyHeight = Math.max(36, widgetHeight - pad * 2 - 26);
  // Glance columns hold at most ten children; leave room for the header.
  const itemUnit = compact ? 22 : 24;
  const maxItems = Math.max(1, Math.min(8, Math.floor(bodyHeight / itemUnit)));
  const visible = items.slice(0, maxItems);

  const listContent = (
    <Column modifiers={[fillMaxSize(), compact ? paddingAll(pad) : padding(pad, pad, 8, pad)]}>
      <Text color={colors.accent} maxLines={1} style={{ fontSize: 15, fontWeight: "bold" }}>
        {title}
      </Text>
      <Spacer modifiers={[height(6)]} />
      {state === "signedOut" ? (
        <Text color={colors.muted} maxLines={3} style={{ fontSize: 12 }}>
          {signedOutMessage}
        </Text>
      ) : state === "unavailable" ? (
        <Text color={colors.muted} maxLines={3} style={{ fontSize: 12 }}>
          {unavailableMessage}
        </Text>
      ) : visible.length === 0 ? (
        <Text color={colors.muted} maxLines={2} style={{ fontSize: 12 }}>
          {emptyMessage}
        </Text>
      ) : (
        <Column modifiers={[fillMaxWidth()]}>
          {visible.map((item) => (
            <Row
              key={item.id}
              verticalAlignment="top"
              modifiers={[fillMaxWidth(), padding(0, 0, 0, 5)]}
            >
              <Box modifiers={[padding(0, 2, 0, 0)]}>
                <Image
                  source={{
                    uri: item.done ? "t3_widget_check_circle" : "t3_widget_circle_outline",
                  }}
                  tint={item.done ? colors.muted : colors.accent}
                  contentDescription={null}
                  modifiers={[size(13, 13)]}
                />
              </Box>
              <Spacer modifiers={[width(7)]} />
              <Text
                color={item.done ? colors.muted : colors.onSurface}
                maxLines={compact ? 2 : 1}
                style={{
                  fontSize: 12,
                  textDecoration: item.done ? "lineThrough" : "none",
                }}
                modifiers={[width(textWidth)]}
              >
                {item.text}
              </Text>
            </Row>
          ))}
        </Column>
      )}
    </Column>
  );

  if (compact) {
    return (
      <Fragment key="link:context?tab=today">
        <Button
          colors={{ containerColor: colors.surface }}
          modifiers={[fillMaxSize()]}
          onClick={() => {}}
        >
          {listContent}
        </Button>
      </Fragment>
    );
  }

  const belowAskHeight = Math.max(0, widgetHeight - pad * 2 - askButtonSize);

  return (
    <Row modifiers={[fillMaxSize(), background(colors.surface)]}>
      <Box modifiers={[width(listWidth), fillMaxHeight()]}>
        <Fragment key="link:context?tab=today">
          <Button
            colors={{ containerColor: colors.surface }}
            modifiers={[fillMaxSize()]}
            onClick={() => {}}
          >
            {listContent}
          </Button>
        </Fragment>
      </Box>
      <Column
        horizontalAlignment="center"
        modifiers={[width(askColumnWidth), fillMaxHeight(), padding(0, pad, pad, pad)]}
      >
        <Fragment key="link:ask">
          <Button
            colors={{ containerColor: colors.askContainer }}
            modifiers={[size(askButtonSize, askButtonSize), cornerRadius(24)]}
            onClick={() => {}}
          >
            <Image
              source={{ uri: "t3_widget_chat_bubble" }}
              tint={colors.accent}
              // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
              contentDescription="Ask Friday"
              modifiers={[size(22, 22)]}
            />
          </Button>
        </Fragment>
        {belowAskHeight > 8 ? (
          <Fragment key="link:context?tab=today">
            <Button
              colors={{ containerColor: colors.surface }}
              modifiers={[width(askButtonSize), height(belowAskHeight)]}
              onClick={() => {}}
            >
              <Spacer modifiers={[size(1, 1)]} />
            </Button>
          </Fragment>
        ) : null}
      </Column>
    </Row>
  );
}

export default createWidget<Partial<TodayWidgetProps>>("TodayWidget", TodayWidget);
