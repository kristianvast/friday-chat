import {
  CASUAL_PROVIDER_INSTANCE_ID,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  type ProviderInstanceId,
  type ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SegmentedControl } from "../../components/ui/SegmentedControl";
import type { ModelOption } from "../../lib/modelOptions";

export const COMPLEX_PROVIDER_INSTANCE_ID = defaultInstanceIdForDriver(
  ProviderDriverKind.make("omo"),
);

export function resolveAgentSwitchTarget(input: {
  readonly targetInstanceId: ProviderInstanceId;
  readonly currentModelSlug: string | null | undefined;
  readonly serverConfig: T3ServerConfig | null;
  readonly modelOptions: ReadonlyArray<ModelOption>;
}): { readonly instanceId: ProviderInstanceId; readonly model: string } | null {
  const provider = input.serverConfig?.providers.find(
    (candidate) => candidate.instanceId === input.targetInstanceId,
  );
  if (
    !provider ||
    !provider.enabled ||
    !provider.installed ||
    provider.auth.status === "unauthenticated"
  ) {
    return null;
  }
  const targetOptions = input.modelOptions.filter(
    (option) => option.providerKey === input.targetInstanceId && !option.isUnavailable,
  );
  const keepsModel =
    input.currentModelSlug != null &&
    targetOptions.some((option) => option.selection.model === input.currentModelSlug);
  const model = keepsModel
    ? input.currentModelSlug
    : ((provider.models.find((m) => m.isDefault) ?? provider.models[0])?.slug ??
      targetOptions[0]?.selection.model);
  if (!model) return null;
  return { instanceId: input.targetInstanceId, model };
}

export function ComposerAgentSwitch(props: {
  readonly serverConfig: T3ServerConfig | null;
  readonly modelOptions: ReadonlyArray<ModelOption>;
  readonly selectedInstanceId: ProviderInstanceId | null | undefined;
  readonly selectedModelSlug: string | null | undefined;
  readonly disabled?: boolean;
  readonly onPick: (instanceId: ProviderInstanceId, model: string) => void;
}) {
  const gt = useGT();
  const isUsable = (instanceId: ProviderInstanceId) => {
    const provider = props.serverConfig?.providers.find(
      (candidate) => candidate.instanceId === instanceId,
    );
    return (
      provider !== undefined &&
      provider.enabled &&
      provider.installed &&
      provider.auth.status !== "unauthenticated"
    );
  };
  if (!isUsable(CASUAL_PROVIDER_INSTANCE_ID) || !isUsable(COMPLEX_PROVIDER_INSTANCE_ID)) {
    return null;
  }

  const selected: ProviderInstanceId =
    props.selectedInstanceId === CASUAL_PROVIDER_INSTANCE_ID
      ? CASUAL_PROVIDER_INSTANCE_ID
      : COMPLEX_PROVIDER_INSTANCE_ID;

  return (
    <View
      testID="composer-agent-switch"
      className="w-[220px]"
      pointerEvents={props.disabled ? "none" : "auto"}
      style={props.disabled ? { opacity: 0.5 } : undefined}
    >
      <SegmentedControl<ProviderInstanceId>
        size="compact"
        options={[
          {
            value: CASUAL_PROVIDER_INSTANCE_ID,
            label: gt("Casual", { $context: "agent mode for quick, small jobs" }),
          },
          {
            value: COMPLEX_PROVIDER_INSTANCE_ID,
            label: gt("Complex", { $context: "agent mode for big, long jobs" }),
          },
        ]}
        selected={selected}
        onSelect={(nextInstanceId) => {
          if (props.disabled || nextInstanceId === props.selectedInstanceId) return;
          const target = resolveAgentSwitchTarget({
            targetInstanceId: nextInstanceId,
            currentModelSlug: props.selectedModelSlug,
            serverConfig: props.serverConfig,
            modelOptions: props.modelOptions,
          });
          if (target) {
            props.onPick(target.instanceId, target.model);
          }
        }}
      />
    </View>
  );
}
