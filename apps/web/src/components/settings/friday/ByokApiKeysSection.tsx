import { T, useGT } from "gt-react";
import { CheckCircle2Icon, KeyRoundIcon, ShieldCheckIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import {
  fridayApi,
  type FridayAuthProvider,
  type FridayVerifyResult,
} from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsRow } from "../settingsLayout";
import { errorMessage, FridayEmptyRow } from "./fridayShared";

interface DraftState {
  readonly apiKey: string;
  readonly baseUrl: string;
}

const EMPTY_DRAFT: DraftState = { apiKey: "", baseUrl: "" };

export function ByokApiKeysSection({
  providers,
  onChanged,
}: {
  readonly providers: readonly FridayAuthProvider[];
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const [drafts, setDrafts] = useState<Readonly<Record<string, DraftState>>>({});
  const [verifications, setVerifications] = useState<Readonly<Record<string, FridayVerifyResult>>>(
    {},
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const updateDraft = (providerId: string, patch: Partial<DraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [providerId]: { ...(prev[providerId] ?? EMPTY_DRAFT), ...patch },
    }));
  };

  const verify = async (provider: FridayAuthProvider) => {
    const draft = drafts[provider.id] ?? EMPTY_DRAFT;
    const key = `verify:${provider.id}`;
    setBusyAction(key);
    try {
      const result = await fridayApi.verifyApiKey({
        providerId: provider.id,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
        ...(draft.baseUrl.trim() ? { baseUrl: draft.baseUrl.trim() } : {}),
      });
      setVerifications((prev) => ({ ...prev, [provider.id]: result }));
      toastManager.add({
        type: result.ok ? "success" : "error",
        title: result.ok
          ? gt("{provider} verified", { provider: provider.label })
          : gt("{provider} verification failed", { provider: provider.label }),
        description:
          result.ok && result.modelsCount !== undefined
            ? gt("{count} models reachable.", { count: result.modelsCount })
            : result.detail,
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not verify {provider}", { provider: provider.label }),
        description: errorMessage(error, gt("Verification request failed.")),
      });
    }
    setBusyAction(null);
  };

  const save = async (provider: FridayAuthProvider) => {
    const draft = drafts[provider.id] ?? EMPTY_DRAFT;
    const apiKey = draft.apiKey.trim();
    if (!apiKey) {
      toastManager.add({ type: "warning", title: gt("Enter an API key before saving.") });
      return;
    }
    const key = `save:${provider.id}`;
    setBusyAction(key);
    try {
      await fridayApi.saveApiKey({
        providerId: provider.id,
        apiKey,
        ...(draft.baseUrl.trim() ? { baseUrl: draft.baseUrl.trim() } : {}),
      });
      setDrafts((prev) => ({ ...prev, [provider.id]: EMPTY_DRAFT }));
      toastManager.add({
        type: "success",
        title: gt("Saved {provider} API key.", { provider: provider.label }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not save {provider} key", { provider: provider.label }),
        description: errorMessage(error, gt("Save failed.")),
      });
    }
    setBusyAction(null);
  };

  const remove = async (provider: FridayAuthProvider) => {
    const key = `remove:${provider.id}`;
    setBusyAction(key);
    try {
      await fridayApi.removeProviderAuth(provider.id);
      setVerifications((prev) => {
        const next = { ...prev };
        delete next[provider.id];
        return next;
      });
      toastManager.add({
        type: "success",
        title: gt("Removed {provider} credentials.", { provider: provider.label }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not remove {provider} credentials", { provider: provider.label }),
        description: errorMessage(error, gt("Remove failed.")),
      });
    }
    setBusyAction(null);
  };

  if (providers.length === 0) {
    return <FridayEmptyRow title={gt("No API key providers available.")} />;
  }

  return (
    <>
      {providers.map((provider) => {
        const draft = drafts[provider.id] ?? EMPTY_DRAFT;
        const verifyResult = verifications[provider.id];
        const isVerifying = busyAction === `verify:${provider.id}`;
        const isSaving = busyAction === `save:${provider.id}`;
        const isRemoving = busyAction === `remove:${provider.id}`;
        const rowBusy = isVerifying || isSaving || isRemoving;
        return (
          <SettingsRow
            key={provider.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span>{provider.label}</span>
                <Badge variant={provider.connected ? "success" : "secondary"} size="sm">
                  {provider.connected ? <T>Connected</T> : <T>Not connected</T>}
                </Badge>
                {provider.maskedKey ? (
                  <span className="font-mono text-2xs text-muted-foreground">
                    {provider.maskedKey}
                  </span>
                ) : null}
              </span>
            }
            description={
              verifyResult ? (
                <span
                  className={
                    verifyResult.ok
                      ? "inline-flex items-center gap-1 text-success-foreground tabular-nums"
                      : "text-destructive-foreground"
                  }
                >
                  {verifyResult.ok ? <CheckCircle2Icon className="size-3" aria-hidden /> : null}
                  {verifyResult.ok && verifyResult.modelsCount !== undefined
                    ? gt("{detail} ({count} models)", {
                        detail: verifyResult.detail,
                        count: verifyResult.modelsCount,
                      })
                    : verifyResult.detail}
                </span>
              ) : provider.id === "ollama" ? (
                gt("Local Ollama server (optional key or custom host URL).")
              ) : (
                gt("Stored locally with 0600 permissions.")
              )
            }
          >
            <div className="mt-2.5 mb-2 flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                size="compact"
                font="mono"
                type="password"
                value={draft.apiKey}
                placeholder={
                  provider.maskedKey ? gt("Replace saved API key...") : gt("Paste API key...")
                }
                onChange={(event) => updateDraft(provider.id, { apiKey: event.target.value })}
                className="sm:flex-1"
                aria-label={gt("{provider} API key", { provider: provider.label })}
              />
              <Input
                size="compact"
                font="mono"
                value={draft.baseUrl}
                placeholder={gt("Optional base URL")}
                onChange={(event) => updateDraft(provider.id, { baseUrl: event.target.value })}
                className="sm:w-52"
                aria-label={gt("{provider} base URL", { provider: provider.label })}
              />
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="compact"
                  variant="outline"
                  disabled={rowBusy}
                  onClick={() => void verify(provider)}
                >
                  {isVerifying ? (
                    <Spinner size="xs" />
                  ) : (
                    <ShieldCheckIcon className="size-3.5" aria-hidden />
                  )}
                  <T>Verify</T>
                </Button>
                <Button
                  size="compact"
                  variant="default"
                  disabled={rowBusy || draft.apiKey.trim().length === 0}
                  onClick={() => void save(provider)}
                >
                  {isSaving ? (
                    <Spinner size="xs" />
                  ) : (
                    <KeyRoundIcon className="size-3.5" aria-hidden />
                  )}
                  <T>Save</T>
                </Button>
                {provider.maskedKey ? (
                  <Button
                    size="compact"
                    variant="ghost-destructive"
                    disabled={rowBusy}
                    onClick={() => void remove(provider)}
                    aria-label={gt("Remove {provider} API key", { provider: provider.label })}
                  >
                    {isRemoving ? (
                      <Spinner size="xs" />
                    ) : (
                      <Trash2Icon className="size-3.5" aria-hidden />
                    )}
                  </Button>
                ) : null}
              </div>
            </div>
          </SettingsRow>
        );
      })}
    </>
  );
}
