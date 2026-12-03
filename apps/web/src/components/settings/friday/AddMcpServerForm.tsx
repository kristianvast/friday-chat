import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { use, useState } from "react";

import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { errorMessage } from "./fridayShared";
import { FridayToolsApiContext } from "./fridayToolsApiContext";

export type McpTransport = "stdio" | "http" | "sse" | "streamable-http";

export function AddMcpServerForm({
  projectCwd,
  onClose,
  onAdded,
}: {
  readonly projectCwd: string;
  readonly onClose: () => void;
  readonly onAdded: () => void;
}) {
  const gt = useGT();
  const api = use(FridayToolsApiContext);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"global" | "project">("global");
  const [transport, setTransport] = useState<McpTransport>("stdio");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      toastManager.add({ type: "warning", title: gt("Enter an MCP server name.") });
      return;
    }
    if (scope === "project" && !projectCwd.trim()) {
      toastManager.add({
        type: "warning",
        title: gt("Set a project folder to add a project server."),
      });
      return;
    }
    if (transport === "stdio" && !command.trim()) {
      toastManager.add({
        type: "warning",
        title: gt("Enter a command for the stdio server."),
      });
      return;
    }
    if (transport !== "stdio" && !url.trim()) {
      toastManager.add({
        type: "warning",
        title: gt("Enter an HTTP(S) URL for the server."),
      });
      return;
    }
    const config: Record<string, unknown> =
      transport === "stdio"
        ? {
            type: "stdio",
            command: command.trim(),
            ...(argsText.trim() ? { args: argsText.trim().split(/\s+/) } : {}),
          }
        : { type: transport, url: url.trim() };

    setSaving(true);
    try {
      await api.upsertMcpServer({
        name: trimmedName,
        scope,
        ...(scope === "project" ? { projectCwd: projectCwd.trim() } : {}),
        config,
      });
      setName("");
      setCommand("");
      setArgsText("");
      setUrl("");
      toastManager.add({
        type: "success",
        title: gt("Added MCP server {name}.", { name: trimmedName }),
      });
      onAdded();
      onClose();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not add MCP server"),
        description: errorMessage(error, gt("Check server name and configuration.")),
      });
    }
    setSaving(false);
  };

  return (
    <div className="space-y-3 px-3 py-3 sm:px-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Input
          size="compact"
          font="mono"
          value={name}
          placeholder={gt("Server name (e.g. linear)")}
          onChange={(event) => setName(event.target.value)}
          aria-label={gt("MCP server name")}
        />
        <Select
          value={scope}
          onValueChange={(value) => {
            if (value === "global" || value === "project") setScope(value);
          }}
        >
          <SelectTrigger size="compact" aria-label={gt("MCP server scope")}>
            <SelectValue>{scope === "global" ? gt("Global") : gt("Project")}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="global">
              <T>Global</T>
            </SelectItem>
            <SelectItem value="project" disabled={!projectCwd.trim()}>
              <T>Project</T>
            </SelectItem>
          </SelectPopup>
        </Select>
        <Select
          value={transport}
          onValueChange={(value) => {
            if (value) setTransport(value as McpTransport);
          }}
        >
          <SelectTrigger size="compact" aria-label={gt("MCP transport type")}>
            <SelectValue>{transport}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="stdio">stdio</SelectItem>
            <SelectItem value="http">http</SelectItem>
            <SelectItem value="sse">sse</SelectItem>
            <SelectItem value="streamable-http">streamable-http</SelectItem>
          </SelectPopup>
        </Select>
      </div>
      {transport === "stdio" ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            size="compact"
            font="mono"
            value={command}
            placeholder={gt("Command (e.g. npx)")}
            onChange={(event) => setCommand(event.target.value)}
            aria-label={gt("MCP command")}
          />
          <Input
            size="compact"
            font="mono"
            value={argsText}
            placeholder={gt("Arguments (space-separated, optional)")}
            onChange={(event) => setArgsText(event.target.value)}
            aria-label={gt("MCP command arguments")}
          />
        </div>
      ) : (
        <Input
          size="compact"
          font="mono"
          value={url}
          placeholder={gt("Server URL (https://...)")}
          onChange={(event) => setUrl(event.target.value)}
          aria-label={gt("MCP server URL")}
        />
      )}
      <div className="flex justify-end gap-2">
        <Button size="compact" variant="ghost" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button size="compact" disabled={saving} onClick={() => void submit()}>
          {saving ? <Spinner size="xs" /> : <PlusIcon className="size-3.5" aria-hidden />}
          <T>Add MCP Server</T>
        </Button>
      </div>
    </div>
  );
}
