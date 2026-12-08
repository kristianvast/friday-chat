import {
  CASUAL_PROVIDER_INSTANCE_ID,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import {
  isBuiltInLaneId,
  matchLaneForConcreteSelection,
  resolveLaneDisplayName,
  resolveLaneDisplays,
  resolvePadAxisLabels,
  subProviderDisplayName,
  type BuiltInLaneId,
  type ModelPadAxisId,
  type ResolvedLaneDisplay,
} from "@t3tools/shared/fridayModelLanes";
import * as Haptics from "expo-haptics";
import * as Option from "effect/Option";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SubProviderLogo } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import {
  createMobileFridayClient,
  fridayLoadFailure,
  fridayModelRoutingAtom,
} from "../../lib/fridayApi";
import type { ModelOption } from "../../lib/modelOptions";
import { usePreparedConnection } from "../../state/session";

const COMPLEX_INSTANCE_ID = defaultInstanceIdForDriver(ProviderDriverKind.make("omo"));

const LANE_META = {
  "daily-heavy": {
    title: msg("Daily Heavy"),
    subtitle: msg("Daily · Heavy"),
    description: msg("Everyday speed with deeper reasoning for multi-step work."),
  },
  "geeky-heavy": {
    title: msg("Obsessive Heavy"),
    subtitle: msg("Obsessive · Heavy"),
    description: msg("Maximum rigor and highest reasoning effort for hard problems."),
  },
  "daily-normal": {
    title: msg("Daily Normal"),
    subtitle: msg("Daily · Normal"),
    description: msg("Balanced default for quick questions and routine edits."),
  },
  "geeky-normal": {
    title: msg("Obsessive Normal"),
    subtitle: msg("Obsessive · Normal"),
    description: msg("Thorough flagship model at normal reasoning effort."),
  },
} as const satisfies Record<
  BuiltInLaneId,
  { readonly title: string; readonly subtitle: string; readonly description: string }
>;

const PAD_ROWS: readonly (readonly [BuiltInLaneId, BuiltInLaneId])[] = [
  ["daily-heavy", "geeky-heavy"],
  ["daily-normal", "geeky-normal"],
];

export function ModelPickerProfiles(props: {
  readonly environmentId: EnvironmentId | null;
  readonly instanceId: ProviderInstanceId;
  readonly selectedModelSlug: string | null | undefined;
  readonly currentEffort: string | null | undefined;
  readonly instanceOptions: ReadonlyArray<ModelOption>;
  readonly header?: ReactNode;
  readonly onPickComplexLane: (laneId: BuiltInLaneId) => Promise<void>;
  readonly onPickCasualLane: (lane: ResolvedLaneDisplay) => void;
}) {
  const gt = useGT();
  const preparedOption = usePreparedConnection(props.environmentId);
  const prepared = Option.getOrNull(preparedOption);
  const messages = useMessages();
  const routingAtom = fridayModelRoutingAtom(props.environmentId);
  const routingResult = useAtomValue(routingAtom);
  const reloadRouting = useAtomRefresh(routingAtom);
  const routing = AsyncResult.getOrElse(routingResult, () => null);
  const loading = AsyncResult.isInitial(routingResult) || routingResult.waiting;
  const [savingLane, setSavingLane] = useState<BuiltInLaneId | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const error = saveError ?? fridayLoadFailure(routingResult, gt("Could not load model profiles."));

  const lanes = useMemo(
    () =>
      resolveLaneDisplays(
        routing,
        props.instanceOptions.map((opt) => ({
          slug: opt.selection.model,
          name: opt.label,
        })),
      ),
    [routing, props.instanceOptions],
  );

  const isComplex = props.instanceId === COMPLEX_INSTANCE_ID;
  const isCasual = props.instanceId === CASUAL_PROVIDER_INSTANCE_ID;

  const activeLaneId: BuiltInLaneId | null = useMemo(() => {
    if (!lanes) return null;
    if (isComplex && props.selectedModelSlug === "default") {
      return isBuiltInLaneId(routing?.activeProfile) ? routing.activeProfile : "daily-normal";
    }
    const selectedModelSlug = props.selectedModelSlug ?? "";
    const slugToMatch =
      selectedModelSlug === "default"
        ? props.instanceOptions.find((opt) => opt.selection.model === "default")?.resolvesTo ||
          selectedModelSlug
        : selectedModelSlug;
    return matchLaneForConcreteSelection({
      modelSlug: slugToMatch,
      effort: props.currentEffort,
      lanes,
    });
  }, [
    lanes,
    isComplex,
    props.selectedModelSlug,
    props.currentEffort,
    props.instanceOptions,
    routing,
  ]);

  const handleSelectLane = (laneId: BuiltInLaneId) => {
    if (!lanes || savingLane !== null) return;
    void Haptics.selectionAsync();
    if (isComplex && prepared) {
      setSavingLane(laneId);
      setSaveError(null);
      const client = createMobileFridayClient(prepared);
      void client.models
        .saveModelRouting({ activeProfile: laneId })
        .then(() => {
          reloadRouting();
          return props.onPickComplexLane(laneId);
        })
        .catch((err: unknown) => {
          const fallback = gt("Could not save profile.");
          setSaveError(err instanceof Error ? err.message : fallback);
        })
        .finally(() => {
          setSavingLane(null);
        });
      return;
    }
    if (isCasual) {
      props.onPickCasualLane(lanes[laneId]);
    }
  };

  if (loading && !lanes) {
    return (
      <View className="flex-1 items-center justify-center py-12">
        <AppActivityIndicator />
      </View>
    );
  }

  if (!lanes) {
    return (
      <View className="px-6 py-10 items-center gap-3">
        <Text className="text-center text-sm text-foreground-muted">
          {error ?? gt("Model profiles are not available for this environment.")}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={reloadRouting}
          className="rounded-xl bg-grouped-card px-4 py-2 active:opacity-70"
        >
          <Text className="text-sm font-t3-medium text-foreground">
            <T>Retry</T>
          </Text>
        </Pressable>
      </View>
    );
  }

  const defaultAxisLabels: Readonly<Record<ModelPadAxisId, string>> = {
    daily: gt("Daily"),
    geeky: gt("Obsessive"),
    normal: gt("Normal"),
    heavy: gt("Heavy"),
  };
  const padAxisLabels = resolvePadAxisLabels(routing, defaultAxisLabels);
  const defaultLaneTitles: Readonly<Record<BuiltInLaneId, string>> = {
    "daily-heavy": messages(LANE_META["daily-heavy"].title),
    "geeky-heavy": messages(LANE_META["geeky-heavy"].title),
    "daily-normal": messages(LANE_META["daily-normal"].title),
    "geeky-normal": messages(LANE_META["geeky-normal"].title),
  };
  const defaultLaneSubtitles: Readonly<Record<BuiltInLaneId, string>> = {
    "daily-heavy": messages(LANE_META["daily-heavy"].subtitle),
    "geeky-heavy": messages(LANE_META["geeky-heavy"].subtitle),
    "daily-normal": messages(LANE_META["daily-normal"].subtitle),
    "geeky-normal": messages(LANE_META["geeky-normal"].subtitle),
  };
  const laneTitle = (laneId: BuiltInLaneId) =>
    resolveLaneDisplayName(laneId, routing, {
      defaultLaneLabels: defaultLaneTitles,
      defaultAxisLabels,
    });
  const laneSubtitle = (laneId: BuiltInLaneId) =>
    resolveLaneDisplayName(laneId, routing, {
      defaultLaneLabels: defaultLaneSubtitles,
      defaultAxisLabels,
      separator: " · ",
    });

  const displayedLane = activeLaneId ? lanes[activeLaneId] : null;
  const displayedMeta = activeLaneId ? LANE_META[activeLaneId] : null;

  return (
    <ScrollView
      className="flex-1 bg-sheet"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="px-4 pb-8 pt-2 gap-4"
      showsVerticalScrollIndicator={false}
    >
      {props.header}
      <View className="rounded-2xl bg-grouped-card p-3 gap-2">
        <View className="flex-row items-center justify-between px-1">
          <Text className="text-xs font-t3-medium uppercase tracking-wider text-foreground-muted">
            {padAxisLabels.daily}
          </Text>
          <Text className="text-xs font-t3-medium uppercase tracking-wider text-foreground-muted">
            {padAxisLabels.geeky}
          </Text>
        </View>
        {PAD_ROWS.map((row) => (
          <View key={row[0]} className="flex-row gap-2">
            {row.map((laneId) => {
              const lane = lanes[laneId];
              const selected = activeLaneId === laneId;
              const isSaving = savingLane === laneId;
              return (
                <Pressable
                  key={laneId}
                  testID={`model-profile-lane-${laneId}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, busy: isSaving }}
                  onPress={() => handleSelectLane(laneId)}
                  className={cn(
                    "flex-1 rounded-xl border p-3 gap-1.5 active:opacity-75",
                    selected ? "border-accent bg-accent/10" : "border-border-subtle bg-screen",
                  )}
                >
                  <View className="flex-row items-center justify-between gap-1">
                    <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
                      {laneTitle(laneId)}
                    </Text>
                    {isSaving ? (
                      <AppActivityIndicator size="small" />
                    ) : (
                      <SubProviderLogo subProvider={lane.provider} size={14} />
                    )}
                  </View>
                  <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
                    {lane.shortName}
                  </Text>
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {lane.variant}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ))}
        <View className="flex-row items-center justify-between px-1 pt-0.5">
          <Text className="text-2xs text-foreground-muted">
            {gt("Top: {heavy} · Bottom: {normal}", {
              heavy: padAxisLabels.heavy,
              normal: padAxisLabels.normal,
            })}
          </Text>
          <Text className="text-2xs text-foreground-muted">
            {isComplex ? gt("Saved as profile") : gt("Applies model + effort")}
          </Text>
        </View>
      </View>

      {displayedLane && displayedMeta && activeLaneId ? (
        <View className="rounded-2xl bg-grouped-card p-4 gap-2">
          <View className="flex-row items-center gap-2">
            <SubProviderLogo subProvider={displayedLane.provider} size={18} />
            <Text className="text-base font-t3-semibold text-foreground flex-1" numberOfLines={1}>
              {displayedLane.shortName}
            </Text>
            <View className="rounded-md bg-subtle px-2 py-0.5">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {displayedLane.variant}
              </Text>
            </View>
          </View>
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {laneSubtitle(activeLaneId)} · {subProviderDisplayName(displayedLane.provider)}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {messages(displayedMeta.description)}
          </Text>
        </View>
      ) : (
        <View className="rounded-2xl bg-grouped-card p-4 gap-1">
          <Text className="text-sm font-t3-medium text-foreground">
            <T>Custom model selected</T>
          </Text>
          <Text className="text-xs text-foreground-muted">
            <T>Tap any lane above to follow a profile.</T>
          </Text>
        </View>
      )}

      {error ? <Text className="px-1 text-xs text-destructive">{error}</Text> : null}
    </ScrollView>
  );
}
