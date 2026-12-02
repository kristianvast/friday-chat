import type { SystemSettingsPane } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ExternalLinkIcon,
  MicIcon,
  MonitorIcon,
  MousePointerClickIcon,
  ShieldIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import type { FridayPermissionState } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { SettingsRow, SettingsSection } from "../settingsLayout";

export interface ElectronPermissions {
  readonly screenRecording: boolean | null;
  readonly accessibility: boolean | null;
  readonly microphone: boolean | null;
}

const PERMISSION_ROWS = [
  {
    key: "screenRecording",
    pane: "screen-recording",
    title: msg("Screen Recording"),
    description: msg("Required to inspect screen frames and capture desktop previews."),
    icon: MonitorIcon,
  },
  {
    key: "accessibility",
    pane: "accessibility",
    title: msg("Accessibility"),
    description: msg("Required to drive pointer actions, typing, and window inspection."),
    icon: MousePointerClickIcon,
  },
  {
    key: "microphone",
    pane: "microphone",
    title: msg("Microphone"),
    description: msg("Required for voice narration and spoken approvals during desktop sessions."),
    icon: MicIcon,
  },
] as const satisfies readonly {
  readonly key: keyof ElectronPermissions;
  readonly pane: SystemSettingsPane;
  readonly title: ReturnType<typeof msg>;
  readonly description: ReturnType<typeof msg>;
  readonly icon: ComponentType<{ className?: string }>;
}[];

function effectivePermission(
  serverState: FridayPermissionState,
  electronGranted: boolean | null,
): FridayPermissionState {
  if (electronGranted === true) return "granted";
  if (electronGranted === false && serverState === "unknown") return "not_granted";
  return serverState;
}

function permissionMeta(state: FridayPermissionState) {
  switch (state) {
    case "granted":
      return { label: msg("Granted"), variant: "success" as const };
    case "not_granted":
      return { label: msg("Not granted"), variant: "warning" as const };
    case "not_determined":
      return { label: msg("Not requested"), variant: "secondary" as const };
    case "restricted":
      return { label: msg("Restricted"), variant: "error" as const };
    case "unsupported":
      return { label: msg("Unsupported"), variant: "outline" as const };
    default:
      return { label: msg("Unknown"), variant: "outline" as const };
  }
}

export function ComputerUsePermissionsSection({
  serverPermissions,
  electronPermissions,
}: {
  readonly serverPermissions: {
    readonly screenRecording: FridayPermissionState;
    readonly accessibility: FridayPermissionState;
    readonly microphone: FridayPermissionState;
  };
  readonly electronPermissions: ElectronPermissions;
}) {
  const gt = useGT();
  const m = useMessages();

  const openPane = async (pane: SystemSettingsPane, title: string) => {
    const bridge = typeof window !== "undefined" ? window.desktopBridge : undefined;
    if (!bridge?.openSystemSettings) {
      toastManager.add({
        type: "info",
        title: gt("Open macOS System Settings -> Privacy & Security -> {title}", { title }),
      });
      return;
    }
    try {
      const opened = await bridge.openSystemSettings(pane);
      if (!opened) {
        toastManager.add({
          type: "warning",
          title: gt("Could not open {title} settings pane.", { title }),
        });
      }
    } catch {
      toastManager.add({
        type: "error",
        title: gt("Could not open {title} settings pane.", { title }),
      });
    }
  };

  return (
    <SettingsSection
      title={gt("macOS Permissions")}
      icon={<ShieldIcon className="size-4 text-muted-foreground" aria-hidden />}
    >
      {PERMISSION_ROWS.map((row) => {
        const Icon = row.icon;
        const resolved = effectivePermission(
          serverPermissions[row.key],
          electronPermissions[row.key],
        );
        const meta = permissionMeta(resolved);
        const rowTitle = m(row.title);
        return (
          <SettingsRow
            key={row.key}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                <span>{rowTitle}</span>
                <Badge variant={meta.variant} size="sm">
                  {m(meta.label)}
                </Badge>
              </span>
            }
            description={m(row.description)}
            control={
              <Button size="xs" variant="outline" onClick={() => void openPane(row.pane, rowTitle)}>
                <ExternalLinkIcon className="size-3" aria-hidden />
                <T>Open System Settings</T>
              </Button>
            }
          />
        );
      })}
    </SettingsSection>
  );
}
