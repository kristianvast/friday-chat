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
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  size,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type {
  AgentActivityPhase,
  AgentActivityProps,
  AgentActivityRowProps,
} from "./AgentActivity";

export interface AgentActivityWidgetAndroidProps extends AgentActivityProps {
  readonly staleAt?: number;
}

export function AgentActivityWidget(
  publishedProps: Partial<AgentActivityWidgetAndroidProps> | undefined,
  environment: WidgetEnvironment,
) {
  "widget";
  // The widget runtime evaluates this function without the app's module scope.
  const props = publishedProps ?? {};
  const text = props.text;
  const now = Date.now();
  const isDark = environment.colorScheme === "dark";
  const material = getMaterialColors({ scheme: isDark ? "dark" : "light" });
  const colors = {
    surface: material.surface,
    onSurface: material.onSurface,
    muted: material.onSurfaceVariant,
  };

  const phaseTint = (phase: AgentActivityPhase): string => {
    switch (phase) {
      case "waiting_for_approval":
        return isDark ? "#fcd34d" : "#d97706";
      case "waiting_for_input":
        return isDark ? "#a5b4fc" : "#4f46e5";
      case "failed":
        return isDark ? "#fca5a5" : "#dc2626";
      case "completed":
        return isDark ? "#6ee7b7" : "#059669";
      case "stale":
        return colors.muted;
      case "starting":
      case "running":
      default:
        return isDark ? "#7dd3fc" : "#0284c7";
    }
  };

  const phasePriority = (phase: AgentActivityPhase): number => {
    if (phase === "waiting_for_approval" || phase === "waiting_for_input") return 0;
    if (phase === "failed") return 1;
    if (phase === "running" || phase === "starting") return 2;
    return 3;
  };

  const isStale = props.staleAt != null && props.staleAt > 0 && now >= props.staleAt;
  const loaded = props.activities !== undefined;
  const rawRows: AgentActivityRowProps[] = (props.activities ?? []).map((row) =>
    isStale && row.phase !== "completed" && row.phase !== "failed"
      ? {
          ...row,
          phase: "stale" as const,
          status: text?.outOfDate ?? "Out of date",
        }
      : row,
  );
  const rows = [...rawRows].sort((a, b) => phasePriority(a.phase) - phasePriority(b.phase));

  const widgetWidth = environment.width ?? 250;
  const widgetHeight = environment.height ?? 140;
  const compact = widgetWidth < 230;
  const pad = compact ? 12 : 14;
  const contentWidth = Math.max(80, widgetWidth - pad * 2);
  const headerHeight = 20;
  const bodyHeight = Math.max(40, widgetHeight - pad * 2 - headerHeight - 8);
  // Glance columns hold at most ten children; size visible rows to the widget bounds.
  const rowUnit = compact ? 36 : 24;
  const maxRows = compact
    ? Math.max(1, Math.min(4, Math.floor(bodyHeight / rowUnit)))
    : Math.max(2, Math.min(8, Math.floor(bodyHeight / rowUnit)));
  const shown = rows.slice(0, maxRows);

  const attentionCount = rows.filter(
    (row) => row.phase === "waiting_for_approval" || row.phase === "waiting_for_input",
  ).length;
  const workingCount = rows.filter(
    (row) => row.phase === "running" || row.phase === "starting",
  ).length;
  const activeCount = props.activeCount ?? workingCount;
  const summary =
    attentionCount > 0
      ? ((compact ? text?.needYou : text?.needAttention)?.[String(attentionCount)] ??
        `${attentionCount} need${attentionCount === 1 ? "s" : ""} ${compact ? "you" : "attention"}`)
      : workingCount > 0
        ? (text?.active[String(activeCount)] ?? `${activeCount} active`)
        : rows.some((row) => row.phase === "stale")
          ? (text?.outOfDate ?? "Out of date")
          : rows.some((row) => row.phase === "failed")
            ? (text?.failed ?? "Failed")
            : rows.length > 0
              ? (text?.done ?? "Done")
              : "Friday";
  const summaryTint = rows[0] ? phaseTint(rows[0].phase) : colors.muted;
  const emptyMessage = loaded
    ? props.subtitle || text?.noActiveAgents || "No active agents"
    : "Open Friday to load agent activity";

  const linkRow = rows[0];
  const deepLinkPath =
    linkRow && linkRow.deepLink.startsWith("/") && !linkRow.deepLink.startsWith("//")
      ? linkRow.deepLink.slice(1)
      : "";
  const linkKey = `link:${deepLinkPath}`;

  const statusWidth = compact ? contentWidth : Math.min(92, Math.max(68, contentWidth * 0.28));
  const showProject = !compact && widgetWidth >= 280;
  const projectWidth = showProject ? Math.min(84, Math.max(52, contentWidth * 0.24)) : 0;
  const titleWidth = Math.max(
    48,
    contentWidth - statusWidth - projectWidth - (showProject ? 14 : 8),
  );

  const renderRow = (row: AgentActivityRowProps, key: string) =>
    compact ? (
      <Column key={key} modifiers={[fillMaxWidth(), padding(0, 0, 0, 6)]}>
        <Text color={colors.onSurface} maxLines={1} style={{ fontSize: 12, fontWeight: "bold" }}>
          {row.threadTitle}
        </Text>
        <Text color={phaseTint(row.phase)} maxLines={1} style={{ fontSize: 11 }}>
          {row.status}
        </Text>
      </Column>
    ) : (
      <Row
        key={key}
        verticalAlignment="center"
        modifiers={[fillMaxWidth(), height(22), padding(0, 0, 0, 2)]}
      >
        <Text
          color={colors.onSurface}
          maxLines={1}
          style={{ fontSize: 13, fontWeight: "bold" }}
          modifiers={[width(titleWidth)]}
        >
          {row.threadTitle}
        </Text>
        {showProject ? (
          <Text
            color={colors.muted}
            maxLines={1}
            style={{ fontSize: 11 }}
            modifiers={[width(projectWidth), padding(6, 0, 0, 0)]}
          >
            {row.projectTitle}
          </Text>
        ) : null}
        <Spacer modifiers={[width(6)]} />
        <Box contentAlignment="centerEnd" modifiers={[width(statusWidth)]}>
          <Text
            color={phaseTint(row.phase)}
            maxLines={1}
            style={{ fontSize: 11, fontWeight: "bold", textAlign: "end" }}
          >
            {row.status}
          </Text>
        </Box>
      </Row>
    );

  return (
    <Fragment key={linkKey}>
      <Button
        colors={{ containerColor: colors.surface }}
        modifiers={[fillMaxSize()]}
        onClick={() => {}}
      >
        <Column modifiers={[fillMaxSize(), paddingAll(pad)]}>
          <Row verticalAlignment="center" modifiers={[fillMaxWidth(), height(headerHeight)]}>
            <Image
              source={{ uri: "notification_icon" }}
              tint={colors.onSurface}
              contentDescription="Friday"
              modifiers={[size(14, 14)]}
            />
            <Spacer modifiers={[width(6)]} />
            <Text color={summaryTint} maxLines={1} style={{ fontSize: 12, fontWeight: "bold" }}>
              {summary}
            </Text>
          </Row>
          <Spacer modifiers={[height(8)]} />
          {shown.length > 0 ? (
            <Column modifiers={[fillMaxWidth()]}>
              {shown.map((row, index) => renderRow(row, `${row.threadId}:${index}`))}
            </Column>
          ) : (
            <Text color={colors.muted} maxLines={2} style={{ fontSize: 12 }}>
              {emptyMessage}
            </Text>
          )}
        </Column>
      </Button>
    </Fragment>
  );
}

export default createWidget<Partial<AgentActivityWidgetAndroidProps>>(
  "AgentActivity",
  AgentActivityWidget,
);
