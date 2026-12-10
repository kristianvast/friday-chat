import { requireOptionalNativeModule } from "expo";

import { m, type MessageResolver } from "../i18n/messages";
import type { AgentActivityWidgetAndroidProps } from "./AgentActivityWidget.android";
import {
  agentActivityWidgetTimeline,
  type AgentActivityWidgetSource,
} from "./agentActivityWidgetTimeline";
import { publishAndroidWidgetSnapshot } from "./androidWidgetSnapshot";

let last: { readonly source: AgentActivityWidgetSource; readonly publishedAt: number } | null =
  null;

export async function publishAgentActivityWidget(
  source: AgentActivityWidgetSource,
  resolve: MessageResolver = m,
) {
  const publishedAt = Date.now();
  last = { source, publishedAt };
  await updateSnapshot(source, publishedAt, resolve);
}

export async function republishAgentActivityWidget(resolve: MessageResolver) {
  if (last !== null) await updateSnapshot(last.source, last.publishedAt, resolve);
}

async function updateSnapshot(
  source: AgentActivityWidgetSource,
  publishedAt: number,
  resolve: MessageResolver,
) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const timeline = agentActivityWidgetTimeline(source, publishedAt, resolve);
  const current = timeline[0]?.props;
  if (!current) return;
  const staleAt = timeline[1]?.date.getTime();
  const snapshot: AgentActivityWidgetAndroidProps =
    staleAt === undefined ? current : { ...current, staleAt };

  const { default: widget } = await import("./AgentActivityWidget.android");
  publishAndroidWidgetSnapshot(
    "AgentActivity",
    snapshot,
    () => widget.updateSnapshot(snapshot),
    staleAt === undefined ? [] : [staleAt],
  );
}
