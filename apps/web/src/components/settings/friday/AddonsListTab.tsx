import { T, useGT } from "gt-react";
import { use, useState } from "react";

import { type FridayAddonEntry, type FridayToolsConfigState } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Switch } from "../../ui/switch";
import { toastManager } from "../../ui/toast";
import { SettingsRow } from "../settingsLayout";
import { errorMessage, FridayEmptyRow } from "./fridayShared";
import { FridayToolsApiContext } from "./fridayToolsApiContext";

function AddonRowGroup({
  heading,
  description,
  items,
  busyId,
  onToggle,
}: {
  readonly heading: string;
  readonly description: string;
  readonly items: readonly FridayAddonEntry[];
  readonly busyId: string | null;
  readonly onToggle: (addon: FridayAddonEntry, enabled: boolean) => void;
}) {
  const gt = useGT();
  if (items.length === 0) return null;
  return (
    <div>
      <div className="border-t border-border/60 bg-muted/20 px-3 py-2 sm:px-4">
        <p className="text-xs font-medium text-foreground">{heading}</p>
        <p className="text-2xs text-muted-foreground">{description}</p>
      </div>
      {items.map((addon) => {
        const busy = busyId === addon.id;
        return (
          <SettingsRow
            key={addon.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span>{addon.name}</span>
                <Badge variant="outline" size="sm">
                  {addon.id}
                </Badge>
                {!addon.editable ? (
                  <Badge variant="warning" size="sm">
                    <T>JSONC read-only</T>
                  </Badge>
                ) : null}
              </span>
            }
            description={
              <span className="space-y-0.5">
                <span className="block">{addon.description}</span>
                <span className="block font-mono text-2xs text-muted-foreground">
                  {addon.configKey}
                </span>
              </span>
            }
            control={
              <Switch
                size="sm"
                checked={addon.enabled}
                disabled={busy || !addon.editable}
                onCheckedChange={(checked) => onToggle(addon, checked)}
                aria-label={gt("Toggle {name}", { name: addon.name })}
              />
            }
          />
        );
      })}
    </div>
  );
}

export function AddonsListTab({
  addons,
  configState,
  filtered,
  onChanged,
}: {
  readonly addons: readonly FridayAddonEntry[];
  readonly configState: FridayToolsConfigState | null;
  readonly filtered: boolean;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const api = use(FridayToolsApiContext);
  const [busyId, setBusyId] = useState<string | null>(null);

  const toggleAddon = async (addon: FridayAddonEntry, enabled: boolean) => {
    setBusyId(addon.id);
    try {
      await api.toggleAddon({ id: addon.id, enabled });
      toastManager.add({
        type: "success",
        title: enabled
          ? gt("{name} enabled for new sessions.", { name: addon.name })
          : gt("{name} disabled for new sessions.", { name: addon.name }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not update {name}", { name: addon.name }),
        description: errorMessage(error, gt("Could not save add-on setting.")),
      });
    }
    setBusyId(null);
  };

  if (addons.length === 0) {
    return (
      <FridayEmptyRow
        title={filtered ? gt("No add-ons match your search") : gt("No configurable add-ons found")}
        description={gt("Supported OmO and engine add-on switches appear here.")}
      />
    );
  }

  const omoAddons = addons.filter((item) => item.group === "omo");
  const engineAddons = addons.filter((item) => item.group === "engine");

  return (
    <>
      {configState?.omoConfigReadOnly || configState?.agentSettingsReadOnly ? (
        <div className="border-t border-border/60 px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
          <T>
            A .jsonc config file takes precedence on disk, so switches backed by that file are
            read-only here.
          </T>
        </div>
      ) : null}

      <AddonRowGroup
        heading={gt("OmO add-ons")}
        description={gt("Saved to ~/.omo/omo.json and applied on the next session.")}
        items={omoAddons}
        busyId={busyId}
        onToggle={(addon, enabled) => void toggleAddon(addon, enabled)}
      />

      <AddonRowGroup
        heading={gt("Built-in engine extensions")}
        description={gt(
          "Saved to agent settings.json (disabledBuiltinExtensions) and applied on the next session.",
        )}
        items={engineAddons}
        busyId={busyId}
        onToggle={(addon, enabled) => void toggleAddon(addon, enabled)}
      />

      <div className="border-t border-border/60 px-3 py-2.5 text-2xs text-muted-foreground sm:px-4">
        <T>
          Only switches honoured by the current OmO runtime are listed. Fixed OmO components such as
          task delegation, LSP, and ultrawork do not expose per-component config keys yet.
        </T>
      </div>
    </>
  );
}
