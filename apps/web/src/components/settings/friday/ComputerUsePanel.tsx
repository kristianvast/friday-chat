import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import { LockKeyholeIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import {
  fridayApi,
  type FridayComputerUseStatus,
  type FridaySafetyGates,
} from "../../../lib/fridayApi";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { Switch } from "../../ui/switch";
import { toastManager } from "../../ui/toast";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settingsLayout";
import {
  ComputerUsePermissionsSection,
  type ElectronPermissions,
} from "./ComputerUsePermissionsSection";
import { ComputerUseSessionSection } from "./ComputerUseSessionSection";
import {
  asyncResultError,
  errorMessage,
  FridayErrorRow,
  FridayLoadingRow,
  useFridayRead,
} from "./fridayShared";

const SAFETY_GATE_ROWS = [
  {
    key: "confirm2FA",
    title: msg("Confirm 2FA"),
    description: msg("Require approval before interacting with two-factor authentication prompts."),
  },
  {
    key: "confirmPayment",
    title: msg("Confirm Payment"),
    description: msg("Require approval before submitting purchases, transfers, or billing forms."),
  },
  {
    key: "confirmDestructive",
    title: msg("Confirm Destructive Steps"),
    description: msg(
      "Require approval before deleting files, revoking access, or irreversible changes.",
    ),
  },
  {
    key: "pauseOnSecureInput",
    title: msg("Pause on Secure Input"),
    description: msg("Automatically pause when a password field or secure input prompt has focus."),
  },
] as const satisfies readonly {
  readonly key: keyof FridaySafetyGates;
  readonly title: ReturnType<typeof msg>;
  readonly description: ReturnType<typeof msg>;
}[];

const UNKNOWN_ELECTRON: ElectronPermissions = {
  screenRecording: null,
  accessibility: null,
  microphone: null,
};

async function readElectronPermissions(): Promise<ElectronPermissions> {
  const bridge = typeof window !== "undefined" ? window.desktopBridge : undefined;
  if (!bridge?.checkSystemPermission) return UNKNOWN_ELECTRON;
  const [screenRecording, accessibility, microphone] = await Promise.all([
    bridge.checkSystemPermission("screen-recording").catch(() => null),
    bridge.checkSystemPermission("accessibility").catch(() => null),
    bridge.checkSystemPermission("microphone").catch(() => null),
  ]);
  return { screenRecording, accessibility, microphone };
}

export function ComputerUsePanel() {
  const gt = useGT();
  const m = useMessages();
  const [result, refresh] = useFridayRead("computer-use", async () => {
    const [nextStatus, nextElectron] = await Promise.all([
      fridayApi.getComputerUseStatus(),
      readElectronPermissions(),
    ]);
    return { status: nextStatus, electronPerms: nextElectron };
  });
  const [overrideStatus, setOverrideStatus] = useState<FridayComputerUseStatus | null>(null);
  const [savingGate, setSavingGate] = useState<keyof FridaySafetyGates | null>(null);
  const [busyAction, setBusyAction] = useState<
    "start" | "pause" | "resume" | "stop" | "capture" | "approve" | "deny" | null
  >(null);

  const loaded = AsyncResult.isSuccess(result) ? result.value : null;
  const status = overrideStatus ?? loaded?.status ?? null;
  const electronPerms = loaded?.electronPerms ?? UNKNOWN_ELECTRON;
  const loading = result.waiting || AsyncResult.isInitial(result);
  const error = asyncResultError(result, gt("Could not load computer use status."));

  const handleRefresh = () => {
    setOverrideStatus(null);
    refresh();
  };

  const toggleGate = async (key: keyof FridaySafetyGates, value: boolean) => {
    setSavingGate(key);
    try {
      const updated = await fridayApi.updateSafetyGates({ [key]: value });
      setOverrideStatus(updated);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not update safety gate"),
        description: errorMessage(err, gt("Update failed.")),
      });
    }
    setSavingGate(null);
  };

  const controlSession = async (
    action: "start" | "pause" | "resume" | "stop" | "capture" | "approve" | "deny",
    goal?: string,
  ) => {
    setBusyAction(action);
    try {
      const updated = await fridayApi.controlComputerUse({
        action,
        ...(goal ? { goal } : {}),
      });
      setOverrideStatus(updated);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not {action} session", { action }),
        description: errorMessage(err, gt("Session action failed.")),
      });
    }
    setBusyAction(null);
  };

  if (loading && !status) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt("Computer Use")}>
          <FridayLoadingRow label={gt("Checking permissions and computer-use status...")} />
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  if (error && !status) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt("Computer Use")}>
          <FridayErrorRow message={error} onRetry={handleRefresh} />
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  if (!status) return null;

  return (
    <SettingsPageContainer>
      <div className="flex items-center justify-end">
        <Button size="xs" variant="outline" disabled={loading} onClick={handleRefresh}>
          {loading ? <Spinner size="xs" /> : <RefreshCwIcon className="size-3" aria-hidden />}
          <T>Refresh</T>
        </Button>
      </div>

      <ComputerUsePermissionsSection
        serverPermissions={status.permissions}
        electronPermissions={electronPerms}
      />

      <SettingsSection
        title={gt("Safety Gates")}
        icon={<LockKeyholeIcon className="size-4 text-muted-foreground" aria-hidden />}
      >
        {SAFETY_GATE_ROWS.map((row) => (
          <SettingsRow
            key={row.key}
            title={m(row.title)}
            description={m(row.description)}
            control={
              <Switch
                checked={status.safetyGates[row.key]}
                disabled={savingGate === row.key}
                onCheckedChange={(checked) => void toggleGate(row.key, checked)}
                aria-label={m(row.title)}
              />
            }
          />
        ))}
      </SettingsSection>

      <ComputerUseSessionSection
        status={status}
        busyAction={busyAction}
        onAction={(action, goal) => void controlSession(action, goal)}
      />
    </SettingsPageContainer>
  );
}
