import {
  CASUAL_PROVIDER_INSTANCE_ID,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";

import type { AppModelOption } from "../../modelSelection";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";

export const COMPLEX_INSTANCE_ID = defaultInstanceIdForDriver(ProviderDriverKind.make("omo"));

export function ComposerAgentSwitch(props: {
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  selectedInstanceId: ProviderInstanceId;
  selectedModel: string;
  /** Active instance of a started thread; switching stays unlocked across compatible continuation groups. */
  lockedInstanceId: ProviderInstanceId | null;
  canSwitchAgent: boolean;
  disabled: boolean;
  onPick: (instanceId: ProviderInstanceId, model: string) => void;
}) {
  const gt = useGT();
  const usable = (instanceId: ProviderInstanceId) =>
    props.instanceEntries.find(
      (entry) => entry.instanceId === instanceId && entry.enabled && entry.isAvailable,
    );
  const casual = usable(CASUAL_PROVIDER_INSTANCE_ID);
  const complex = usable(COMPLEX_INSTANCE_ID);
  if (!casual || !complex) return null;
  const lockedEntry =
    props.lockedInstanceId !== null
      ? props.instanceEntries.find((entry) => entry.instanceId === props.lockedInstanceId)
      : undefined;
  const canSwitchTo = (entry: ProviderInstanceEntry) => {
    if (props.lockedInstanceId === null || entry.instanceId === props.lockedInstanceId) return true;
    return (
      props.canSwitchAgent &&
      lockedEntry !== undefined &&
      lockedEntry.driverKind === entry.driverKind &&
      Boolean(lockedEntry.continuationGroupKey) &&
      lockedEntry.continuationGroupKey === entry.continuationGroupKey
    );
  };
  const agents = [
    { entry: casual, label: gt("Casual", { $context: "agent mode for quick, small jobs" }) },
    { entry: complex, label: gt("Complex", { $context: "agent mode for big, long jobs" }) },
  ];
  return (
    <ToggleGroup
      data-composer-agent-switch
      aria-label={gt("Agent")}
      value={[props.selectedInstanceId]}
      onValueChange={(values) => {
        const next = agents.find(({ entry }) => entry.instanceId === values[0])?.entry;
        if (!next || next.instanceId === props.selectedInstanceId || !canSwitchTo(next)) return;
        const keepsModel = props.modelOptionsByInstance
          .get(next.instanceId)
          ?.some((option) => option.slug === props.selectedModel);
        const model = keepsModel
          ? props.selectedModel
          : (next.models.find((option) => option.isDefault) ?? next.models[0])?.slug;
        if (model) props.onPick(next.instanceId, model);
      }}
    >
      {agents.map(({ entry, label }) => (
        <ToggleGroupItem
          key={entry.instanceId}
          value={entry.instanceId}
          disabled={props.disabled || !canSwitchTo(entry)}
        >
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
