import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { msg, T, useGT, Var } from "gt-react";
import {
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LogInIcon,
  ShieldCheckIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { m } from "~/i18n/messages";

import {
  fridayApi,
  type FridayAuthProvider,
  type FridayCodexBarProviderUsage,
  type FridayOAuthSession,
  type FridayVerifyResult,
} from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { errorMessage, openExternalUrl } from "./fridayShared";

function sessionBadgeVariant(status: FridayOAuthSession["status"]) {
  if (status === "completed") return "success" as const;
  if (status === "failed") return "error" as const;
  if (status === "cancelled") return "secondary" as const;
  return "info" as const;
}

export function ProviderConnectPanel({
  provider,
  usageHint,
  onChanged,
}: {
  readonly provider: FridayAuthProvider;
  readonly usageHint?: FridayCodexBarProviderUsage;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const [sessions, setSessions] = useState<Readonly<Record<string, FridayOAuthSession>>>({});
  const [apiKeyDrafts, setApiKeyDrafts] = useState<
    Readonly<Record<string, { readonly apiKey: string; readonly baseUrl: string }>>
  >({});
  const [verifications, setVerifications] = useState<Readonly<Record<string, FridayVerifyResult>>>(
    {},
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeSessionIds = Object.values(sessions)
    .filter((session) => session.status === "running")
    .map((session) => session.sessionId);
  const activeKey = activeSessionIds.join(",");

  const [pollState, setPollState] = useState<{
    readonly key: string;
    readonly atom: Atom.Atom<number>;
  }>(() => ({ key: "", atom: Atom.make(() => 0) }));

  if (pollState.key !== activeKey) {
    const ids = activeKey ? activeKey.split(",") : [];
    setPollState({
      key: activeKey,
      atom: Atom.make((get) => {
        if (ids.length === 0) return 0;
        let cancelled = false;
        const poll = async () => {
          for (const sessionId of ids) {
            try {
              const latest = await fridayApi.getOAuthSession(sessionId);
              if (cancelled) return;
              setSessions((prev) => ({ ...prev, [latest.providerId]: latest }));
              if (latest.status === "completed") {
                toastManager.add({
                  type: "success",
                  title: m(msg("Subscription sign-in completed.")),
                });
                onChanged();
              } else if (latest.status === "failed") {
                toastManager.add({
                  type: "error",
                  title: m(msg("Subscription sign-in failed.")),
                });
              }
            } catch {
              if (cancelled) return;
            }
          }
        };
        const timer = window.setInterval(() => void poll(), 1500);
        get.addFinalizer(() => {
          cancelled = true;
          window.clearInterval(timer);
        });
        return 0;
      }),
    });
  }
  useAtomValue(pollState.atom);

  const draft = apiKeyDrafts[provider.id] ?? { apiKey: "", baseUrl: "" };
  const updateDraft = (patch: Partial<{ readonly apiKey: string; readonly baseUrl: string }>) => {
    setApiKeyDrafts((prev) => ({
      ...prev,
      [provider.id]: { ...(prev[provider.id] ?? { apiKey: "", baseUrl: "" }), ...patch },
    }));
  };

  const startLogin = async () => {
    setBusyAction(`oauth:${provider.id}`);
    try {
      const session = await fridayApi.startOAuthLogin(provider.id);
      setSessions((prev) => ({ ...prev, [provider.id]: session }));
      if (session.url) openExternalUrl(session.url);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not start {provider} sign-in", { provider: provider.label }),
        description: errorMessage(error, gt("OAuth launch failed.")),
      });
    }
    setBusyAction(null);
  };

  const cancelLogin = async (session: FridayOAuthSession) => {
    setBusyAction(`cancel:${provider.id}`);
    try {
      await fridayApi.cancelOAuthSession(session.sessionId);
      setSessions((prev) => ({
        ...prev,
        [session.providerId]: { ...session, status: "cancelled" },
      }));
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not cancel sign-in"),
        description: errorMessage(error, gt("Cancel failed.")),
      });
    }
    setBusyAction(null);
  };

  const removeAuth = async () => {
    setBusyAction(`remove:${provider.id}`);
    try {
      await fridayApi.removeProviderAuth(provider.id);
      setVerifications((prev) => {
        const next = { ...prev };
        delete next[provider.id];
        return next;
      });
      toastManager.add({
        type: "success",
        title: gt("Disconnected {provider}.", { provider: provider.label }),
      });
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not disconnect {provider}", { provider: provider.label }),
        description: errorMessage(error, gt("Removal failed.")),
      });
    }
    setBusyAction(null);
  };

  const verifyKey = async () => {
    setBusyAction(`verify:${provider.id}`);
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

  const saveKey = async () => {
    const apiKey = draft.apiKey.trim();
    if (!apiKey) {
      toastManager.add({ type: "warning", title: gt("Enter an API key before saving.") });
      return;
    }
    setBusyAction(`save:${provider.id}`);
    try {
      await fridayApi.saveApiKey({
        providerId: provider.id,
        apiKey,
        ...(draft.baseUrl.trim() ? { baseUrl: draft.baseUrl.trim() } : {}),
      });
      setApiKeyDrafts((prev) => ({ ...prev, [provider.id]: { apiKey: "", baseUrl: "" } }));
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

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(provider.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === provider.id ? null : prev)), 1500);
    } catch {
      toastManager.add({ type: "error", title: gt("Could not copy verification code.") });
    }
  };

  if (provider.authType === "oauth") {
    const session = sessions[provider.id];
    const polling = session?.status === "running";
    const busy = busyAction !== null;
    const emailLabel = usageHint?.account ?? provider.accountLabel;
    const planLabel = usageHint?.plan;

    return (
      <div className="space-y-3 rounded-lg border border-border/50 bg-background/50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-foreground">
                {emailLabel ?? gt("Subscription account")}
              </span>
              {planLabel ? (
                <Badge variant="outline" size="sm">
                  {planLabel}
                </Badge>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {provider.connected ? (
                <T>Signed in via OAuth subscription.</T>
              ) : (
                <T>Sign in with your own subscription via OAuth.</T>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {polling && session ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void cancelLogin(session)}
              >
                <XIcon className="size-3" aria-hidden />
                <T>Cancel</T>
              </Button>
            ) : (
              <Button
                size="xs"
                variant={provider.connected ? "outline" : "default"}
                disabled={busy}
                onClick={() => void startLogin()}
              >
                {busyAction === `oauth:${provider.id}` ? (
                  <Spinner size="xs" />
                ) : (
                  <LogInIcon className="size-3" aria-hidden />
                )}
                {provider.connected ? <T>Sign in again</T> : <T>Sign in</T>}
              </Button>
            )}
            {provider.connected ? (
              <Button
                size="icon-xs"
                variant="ghost-destructive"
                disabled={busy}
                onClick={() => void removeAuth()}
                aria-label={gt("Remove {provider} credentials", { provider: provider.label })}
              >
                <Trash2Icon className="size-3.5" aria-hidden />
              </Button>
            ) : null}
          </div>
        </div>

        {session ? (
          <div className="space-y-2 border-t border-border/50 pt-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {polling ? <Spinner size="xs" tone="muted" /> : null}
                <Badge variant={sessionBadgeVariant(session.status)} size="sm">
                  {session.status}
                </Badge>
                {session.userCode ? (
                  <span className="inline-flex items-center gap-1.5 font-mono text-foreground">
                    <span>
                      <T>
                        Code: <Var>{session.userCode}</Var>
                      </T>
                    </span>
                    <Button
                      size="icon-micro"
                      variant="ghost"
                      onClick={() => void copyCode(session.userCode ?? "")}
                      aria-label={gt("Copy verification code")}
                    >
                      {copiedId === provider.id ? (
                        <CheckIcon className="size-3" aria-hidden />
                      ) : (
                        <CopyIcon className="size-3" aria-hidden />
                      )}
                    </Button>
                  </span>
                ) : null}
              </div>
              {session.url ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => openExternalUrl(session.url ?? "")}
                >
                  <ExternalLinkIcon className="size-3" aria-hidden />
                  <T>Open verification link</T>
                </Button>
              ) : null}
            </div>
            {session.outputTail.trim().length > 0 ? (
              <pre className="max-h-24 overflow-y-auto rounded-md bg-muted/40 p-2 font-mono text-2xs text-muted-foreground whitespace-pre-wrap break-all">
                {session.outputTail}
              </pre>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  const verifyResult = verifications[provider.id];
  const busy = busyAction !== null;

  return (
    <div className="space-y-2.5 rounded-lg border border-border/50 bg-background/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">
          <T>API key</T>
        </span>
        {provider.maskedKey ? (
          <span className="font-mono text-2xs text-muted-foreground">{provider.maskedKey}</span>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          size="compact"
          font="mono"
          type="password"
          value={draft.apiKey}
          placeholder={provider.maskedKey ? gt("Replace saved API key...") : gt("Paste API key...")}
          onChange={(event) => updateDraft({ apiKey: event.target.value })}
          className="sm:flex-1"
          aria-label={gt("{provider} API key", { provider: provider.label })}
        />
        <Input
          size="compact"
          font="mono"
          value={draft.baseUrl}
          placeholder={gt("Optional base URL")}
          onChange={(event) => updateDraft({ baseUrl: event.target.value })}
          className="sm:w-44"
          aria-label={gt("{provider} base URL", { provider: provider.label })}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          {verifyResult ? (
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
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="compact" variant="outline" disabled={busy} onClick={() => void verifyKey()}>
            {busyAction === `verify:${provider.id}` ? (
              <Spinner size="xs" />
            ) : (
              <ShieldCheckIcon className="size-3.5" aria-hidden />
            )}
            <T>Verify</T>
          </Button>
          <Button
            size="compact"
            variant="default"
            disabled={busy || draft.apiKey.trim().length === 0}
            onClick={() => void saveKey()}
          >
            {busyAction === `save:${provider.id}` ? (
              <Spinner size="xs" />
            ) : (
              <KeyRoundIcon className="size-3.5" aria-hidden />
            )}
            <T>Save</T>
          </Button>
          {provider.maskedKey ? (
            <Button
              size="icon-xs"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => void removeAuth()}
              aria-label={gt("Remove {provider} API key", { provider: provider.label })}
            >
              <Trash2Icon className="size-3.5" aria-hidden />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
