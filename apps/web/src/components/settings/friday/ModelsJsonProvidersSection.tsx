import { T, useGT, useMessages } from "gt-react";
import { PlusIcon, ServerIcon, ShieldCheckIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import {
  fridayApi,
  type FridayModelsJsonCatalog,
  type FridayModelsJsonProvider,
  type FridayVerifyResult,
} from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsRow, SettingsSection } from "../settingsLayout";
import { AddCustomServerForm, CUSTOM_API_LABELS } from "./AddCustomServerForm";
import { errorMessage, FridayEmptyRow } from "./fridayShared";

export function ModelsJsonProvidersSection({
  catalog,
  onChanged,
}: {
  readonly catalog: FridayModelsJsonCatalog | null;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [showAdd, setShowAdd] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [results, setResults] = useState<Readonly<Record<string, FridayVerifyResult>>>({});

  const providers = catalog?.providers ?? [];

  const testServer = async (provider: FridayModelsJsonProvider) => {
    setBusyId(`test:${provider.id}`);
    try {
      const result = provider.builtin
        ? await fridayApi.verifyApiKey({ providerId: provider.id })
        : await fridayApi.testCustomServer(provider.id);
      setResults((prev) => ({ ...prev, [provider.id]: result }));
      toastManager.add({
        type: result.ok ? "success" : "error",
        title: result.ok
          ? gt("{name} is reachable", { name: provider.name })
          : gt("{name} test failed", { name: provider.name }),
        description:
          result.ok && result.modelsCount !== undefined
            ? gt("{count} models discovered.", { count: result.modelsCount })
            : result.detail,
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not test {name}", { name: provider.name }),
        description: errorMessage(error, gt("Server test failed.")),
      });
    }
    setBusyId(null);
  };

  const removeServer = async (provider: FridayModelsJsonProvider) => {
    setBusyId(`remove:${provider.id}`);
    try {
      await fridayApi.removeCustomServer(provider.id);
      toastManager.add({
        type: "success",
        title: gt("Removed {name}.", { name: provider.name }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not remove {name}", { name: provider.name }),
        description: errorMessage(error, gt("Removal failed.")),
      });
    }
    setBusyId(null);
  };

  return (
    <SettingsSection
      title={gt("Providers")}
      icon={<ServerIcon className="size-4 text-muted-foreground" aria-hidden />}
      headerAction={
        <Button size="xs" variant="outline" onClick={() => setShowAdd((prev) => !prev)}>
          <PlusIcon className="size-3" aria-hidden />
          {showAdd ? <T>Close</T> : <T>Add server</T>}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
        <span>
          <T>From models.json, shared with the omo CLI</T>
        </span>
        <span className="font-mono text-2xs">~/.omo/agent/models.json</span>
      </div>

      {showAdd ? (
        <AddCustomServerForm
          onSaved={() => {
            setShowAdd(false);
            onChanged();
          }}
        />
      ) : null}

      {providers.length === 0 ? (
        <FridayEmptyRow
          title={gt("No providers in models.json")}
          description={gt(
            "Add an OpenAI-compatible, Anthropic-compatible, or local Ollama endpoint.",
          )}
        />
      ) : (
        providers.map((provider) => {
          const result = results[provider.id];
          const testing = busyId === `test:${provider.id}`;
          const removing = busyId === `remove:${provider.id}`;
          const modelNames = provider.models.map((item) => item.name ?? item.id);
          return (
            <SettingsRow
              key={provider.id}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span>{provider.name}</span>
                  <span className="font-mono text-2xs text-muted-foreground">{provider.id}</span>
                  <Badge variant="outline" size="sm">
                    {m(CUSTOM_API_LABELS[provider.api])}
                  </Badge>
                </span>
              }
              description={
                <span className="space-y-0.5">
                  {modelNames.length > 0 ? (
                    <span className="block text-foreground/80">
                      {modelNames.join(", ")}
                      {" · "}
                      <T>On</T>
                    </span>
                  ) : (
                    <span className="block">
                      <T>No models listed</T>
                      {" · "}
                      <T>On</T>
                    </span>
                  )}
                  {provider.baseUrl ? (
                    <span className="block font-mono text-2xs">{provider.baseUrl}</span>
                  ) : null}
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
                  <Badge variant="success" size="sm">
                    <T>On</T>
                  </Badge>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={testing || removing}
                    onClick={() => void testServer(provider)}
                  >
                    {testing ? (
                      <Spinner size="xs" />
                    ) : (
                      <ShieldCheckIcon className="size-3" aria-hidden />
                    )}
                    <T>Test</T>
                  </Button>
                  {!provider.builtin ? (
                    <Button
                      size="xs"
                      variant="ghost-destructive"
                      disabled={testing || removing}
                      onClick={() => void removeServer(provider)}
                      aria-label={gt("Remove {name}", { name: provider.name })}
                    >
                      {removing ? (
                        <Spinner size="xs" />
                      ) : (
                        <Trash2Icon className="size-3.5" aria-hidden />
                      )}
                    </Button>
                  ) : null}
                </div>
              }
            />
          );
        })
      )}
    </SettingsSection>
  );
}
