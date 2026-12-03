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

const COMPLEX_INSTANCE_ID = defaultInstanceIdForDriver(ProviderDriverKind.make("omo"));

export function ComposerAgentSwitch(props: {
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  selectedInstanceId: ProviderInstanceId;
  selectedModel: string;
  /** A started thread stays on its agent: the engine cannot take over the other one's session. */
  lockedInstanceId: ProviderInstanceId | null;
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
        if (!next || next.instanceId === props.selectedInstanceId) return;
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
          disabled={
            props.disabled ||
            (props.lockedInstanceId !== null && entry.instanceId !== props.lockedInstanceId)
          }
        >
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
