import { T, useGT, useMessages, Var } from "gt-react";
import { PlusIcon, ServerIcon, ShieldCheckIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import {
  fridayApi,
  type FridayCustomServer,
  type FridayVerifyResult,
} from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsRow, SettingsSection } from "../settingsLayout";
import { AddCustomServerForm, CUSTOM_API_LABELS } from "./AddCustomServerForm";
import { errorMessage, FridayEmptyRow } from "./fridayShared";

export function CustomServersSection({
  servers,
  onChanged,
}: {
  readonly servers: readonly FridayCustomServer[];
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [showAdd, setShowAdd] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [results, setResults] = useState<Readonly<Record<string, FridayVerifyResult>>>({});

  const testServer = async (server: FridayCustomServer) => {
    setBusyId(`test:${server.id}`);
    try {
      const result = await fridayApi.testCustomServer(server.id);
      setResults((prev) => ({ ...prev, [server.id]: result }));
      toastManager.add({
        type: result.ok ? "success" : "error",
        title: result.ok
          ? gt("{name} is reachable", { name: server.name })
          : gt("{name} test failed", { name: server.name }),
        description:
          result.ok && result.modelsCount !== undefined
            ? gt("{count} models discovered.", { count: result.modelsCount })
            : result.detail,
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not test {name}", { name: server.name }),
        description: errorMessage(error, gt("Server test failed.")),
      });
    }
    setBusyId(null);
  };

  const removeServer = async (server: FridayCustomServer) => {
    setBusyId(`remove:${server.id}`);
    try {
      await fridayApi.removeCustomServer(server.id);
      toastManager.add({
        type: "success",
        title: gt("Removed {name}.", { name: server.name }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not remove {name}", { name: server.name }),
        description: errorMessage(error, gt("Removal failed.")),
      });
    }
    setBusyId(null);
  };

  return (
    <SettingsSection
      title={gt("Custom Servers")}
      icon={<ServerIcon className="size-4 text-muted-foreground" aria-hidden />}
      headerAction={
        <Button size="xs" variant="outline" onClick={() => setShowAdd((prev) => !prev)}>
          <PlusIcon className="size-3" aria-hidden />
          {showAdd ? <T>Close</T> : <T>Add server</T>}
        </Button>
      }
    >
      {showAdd ? (
        <AddCustomServerForm
          onSaved={() => {
            setShowAdd(false);
            onChanged();
          }}
        />
      ) : null}

      {servers.length === 0 ? (
        <FridayEmptyRow
          title={gt("No custom servers configured")}
          description={gt(
            "Connect any OpenAI-compatible, Anthropic-compatible, or local Ollama endpoint.",
          )}
        />
      ) : (
        servers.map((server) => {
          const result = results[server.id];
          const testing = busyId === `test:${server.id}`;
          const removing = busyId === `remove:${server.id}`;
          return (
            <SettingsRow
              key={server.id}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span>{server.name}</span>
                  <Badge variant="outline" size="sm">
                    {m(CUSTOM_API_LABELS[server.api])}
                  </Badge>
                  {server.models.length > 0 ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      <T>
                        <Var>{server.models.length}</Var> configured
                      </T>
                    </span>
                  ) : null}
                </span>
              }
              description={
                <span className="space-y-0.5">
                  <span className="block font-mono text-2xs">
                    {server.baseUrl ?? <T>No URL</T>}
                  </span>
                  {result ? (
                    <span
                      className={
                        result.ok
                          ? "block text-success-foreground tabular-nums"
                          : "block text-destructive-foreground"
                      }
                    >
                      {result.ok && result.modelsCount !== undefined
                        ? gt("{detail} ({count} models)", {
                            detail: result.detail,
                            count: result.modelsCount,
                          })
                        : result.detail}
                    </span>
                  ) : null}
                </span>
              }
              control={
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={testing || removing}
                    onClick={() => void testServer(server)}
                  >
                    {testing ? (
                      <Spinner size="xs" />
                    ) : (
                      <ShieldCheckIcon className="size-3" aria-hidden />
                    )}
                    <T>Test</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost-destructive"
                    disabled={testing || removing}
                    onClick={() => void removeServer(server)}
                    aria-label={gt("Remove {name}", { name: server.name })}
                  >
                    {removing ? (
                      <Spinner size="xs" />
                    ) : (
                      <Trash2Icon className="size-3.5" aria-hidden />
                    )}
                  </Button>
                </div>
              }
            />
          );
        })
      )}
    </SettingsSection>
  );
}
