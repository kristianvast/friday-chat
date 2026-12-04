import { useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { use, useState } from "react";

import { type FridayMcpServerView } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { Switch } from "../../ui/switch";
import { Toggle } from "../../ui/toggle";
import { toastManager } from "../../ui/toast";
import { SettingsRow } from "../settingsLayout";
import { AddMcpServerForm, type McpTransport } from "./AddMcpServerForm";
import { errorMessage, FridayEmptyRow } from "./fridayShared";
import { FridayToolsApiContext } from "./fridayToolsApiContext";

function transportOf(config: Readonly<Record<string, unknown>>): McpTransport {
  const raw = config["type"];
  if (raw === "http" || raw === "sse" || raw === "streamable-http" || raw === "stdio") return raw;
  return typeof config["url"] === "string" ? "http" : "stdio";
}

function keyNames(value: unknown): string[] {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.keys(value as Record<string, unknown>)
    : [];
}

function serverRowKey(server: FridayMcpServerView): string {
  return `${server.scope}:${server.source}:${server.name}`;
}

export function McpServersTab({
  servers,
  otherAgentLabel,
  projectCwd,
  showAdd,
  onCloseAdd,
  onChanged,
}: {
  readonly servers: readonly FridayMcpServerView[];
  readonly otherAgentLabel: string;
  readonly projectCwd: string;
  readonly showAdd: boolean;
  readonly onCloseAdd: () => void;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const api = use(FridayToolsApiContext);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const trimmedProjectCwd = projectCwd.trim();

  const toggleServer = async (server: FridayMcpServerView, enabled: boolean) => {
    setBusyKey(serverRowKey(server));
    try {
      await api.toggleMcpServer({
        name: server.name,
        scope: server.scope,
        ...(server.scope === "project" && trimmedProjectCwd
          ? { projectCwd: trimmedProjectCwd }
          : {}),
        enabled,
      });
      toastManager.add({
        type: "success",
        title: enabled
          ? gt("{name} enabled.", { name: server.name })
          : gt("{name} disabled.", { name: server.name }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not update {name}", { name: server.name }),
        description: errorMessage(error, gt("Toggle failed.")),
      });
    }
    setBusyKey(null);
  };

  const shareServer = async (server: FridayMcpServerView, shared: boolean) => {
    setBusyKey(serverRowKey(server));
    try {
      await api.shareMcpServer({ name: server.name, shared });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not update {name}", { name: server.name }),
        description: errorMessage(error, gt("Toggle failed.")),
      });
    }
    setBusyKey(null);
  };

  const removeServer = async (server: FridayMcpServerView) => {
    setBusyKey(serverRowKey(server));
    try {
      await api.deleteMcpServer({
        name: server.name,
        scope: server.scope,
        ...(server.scope === "project" && trimmedProjectCwd
          ? { projectCwd: trimmedProjectCwd }
          : {}),
      });
      toastManager.add({
        type: "success",
        title: gt("Deleted MCP server {name}.", { name: server.name }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not delete {name}", { name: server.name }),
        description: errorMessage(error, gt("Delete failed.")),
      });
    }
    setBusyKey(null);
  };

  return (
    <>
      {showAdd ? (
        <AddMcpServerForm projectCwd={projectCwd} onClose={onCloseAdd} onAdded={onChanged} />
      ) : null}

      {servers.length === 0 ? (
        <FridayEmptyRow
          title={gt("No MCP servers configured")}
          description={gt("Add a global or project MCP server to expose external tools to Friday.")}
        />
      ) : (
        servers.map((server) => {
          const transportType = transportOf(server.config);
          const disabled = server.config["disabled"] === true;
          const commandOrUrl =
            typeof server.config["command"] === "string"
              ? server.config["command"]
              : typeof server.config["url"] === "string"
                ? server.config["url"]
                : "";
          const maskedKeys = [
            ...keyNames(server.config["env"]),
            ...keyNames(server.config["headers"]),
          ];
          const rowKey = serverRowKey(server);
          const busy = busyKey === rowKey;
          const editable = server.source !== "claude" && commandOrUrl.length > 0;
          return (
            <SettingsRow
              key={rowKey}
              title={
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs">{server.name}</span>
                  <Badge variant={server.scope === "project" ? "info" : "secondary"} size="sm">
                    {server.scope}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {transportType}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {server.source}
                  </Badge>
                </span>
              }
              description={
                <span className="space-y-1">
                  {commandOrUrl ? (
                    <span className="block font-mono text-2xs text-muted-foreground">
                      {commandOrUrl}
                    </span>
                  ) : null}
                  {maskedKeys.length > 0 ? (
                    <span className="flex flex-wrap gap-1 pt-0.5">
                      {maskedKeys.map((key) => (
                        <Badge key={key} variant="outline" size="sm">
                          {key}: ••••
                        </Badge>
                      ))}
                    </span>
                  ) : null}
                </span>
              }
              control={
                <div className="flex items-center gap-2">
                  {server.shared === undefined ? null : (
                    <Toggle
                      size="xs"
                      variant="outline"
                      pressed={server.shared}
                      disabled={busy}
                      onPressedChange={(pressed) => void shareServer(server, pressed)}
                    >
                      {gt("Also in {agent}", { agent: otherAgentLabel })}
                    </Toggle>
                  )}
                  <Switch
                    size="sm"
                    checked={!disabled}
                    disabled={busy || !editable}
                    onCheckedChange={(checked) => void toggleServer(server, checked)}
                    aria-label={gt("Toggle {name}", { name: server.name })}
                  />
                  <Button
                    size="icon-xs"
                    variant="ghost-destructive"
                    disabled={busy || server.source === "claude"}
                    onClick={() => void removeServer(server)}
                    aria-label={gt("Delete {name}", { name: server.name })}
                  >
                    {busy ? <Spinner size="xs" /> : <Trash2Icon className="size-3.5" aria-hidden />}
                  </Button>
                </div>
              }
            />
          );
        })
      )}
    </>
  );
}
