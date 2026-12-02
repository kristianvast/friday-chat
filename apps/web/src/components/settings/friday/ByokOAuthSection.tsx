import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { msg, T, useGT, Var } from "gt-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon, LogInIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { m } from "~/i18n/messages";

import {
  fridayApi,
  type FridayAuthProvider,
  type FridayOAuthSession,
} from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsRow } from "../settingsLayout";
import { errorMessage, FridayEmptyRow, openExternalUrl } from "./fridayShared";

function sessionBadgeVariant(status: FridayOAuthSession["status"]) {
  if (status === "completed") return "success" as const;
  if (status === "failed") return "error" as const;
  if (status === "cancelled") return "secondary" as const;
  return "info" as const;
}

export function ByokOAuthSection({
  providers,
  onChanged,
}: {
  readonly providers: readonly FridayAuthProvider[];
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const [sessions, setSessions] = useState<Readonly<Record<string, FridayOAuthSession>>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeSessionIds = Object.values(sessions)
    .filter((session) => session.status === "running")
    .map((session) => session.sessionId);
  const activeKey = activeSessionIds.join(",");

  const [pollState, setPollState] = useState<{
    readonly key: string;
    readonly atom: Atom.Atom<number>;
  }>(() => ({
    key: "",
    atom: Atom.make(() => 0),
  }));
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

  const startLogin = async (provider: FridayAuthProvider) => {
    setBusyId(provider.id);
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
    setBusyId(null);
  };

  const cancelLogin = async (session: FridayOAuthSession) => {
    setBusyId(session.providerId);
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
    setBusyId(null);
  };

  const removeAuth = async (provider: FridayAuthProvider) => {
    setBusyId(provider.id);
    try {
      await fridayApi.removeProviderAuth(provider.id);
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
    setBusyId(null);
  };

  const copyCode = async (providerId: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(providerId);
      window.setTimeout(() => setCopiedId((prev) => (prev === providerId ? null : prev)), 1500);
    } catch {
      toastManager.add({ type: "error", title: gt("Could not copy verification code.") });
    }
  };

  if (providers.length === 0) {
    return <FridayEmptyRow title={gt("No OAuth subscription providers found.")} />;
  }

  return (
    <>
      {providers.map((provider) => {
        const session = sessions[provider.id];
        const polling = session?.status === "running";
        const busy = busyId === provider.id;
        return (
          <SettingsRow
            key={provider.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span>{provider.label}</span>
                <Badge variant={provider.connected ? "success" : "secondary"} size="sm">
                  {provider.connected ? <T>Connected</T> : <T>Not connected</T>}
                </Badge>
              </span>
            }
            description={
              provider.accountLabel
                ? provider.accountLabel
                : gt("Sign in with your own subscription via OAuth.")
            }
            control={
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
                    onClick={() => void startLogin(provider)}
                  >
                    {busy ? <Spinner size="xs" /> : <LogInIcon className="size-3" aria-hidden />}
                    {provider.connected ? <T>Reconnect</T> : <T>Sign in</T>}
                  </Button>
                )}
                {provider.connected ? (
                  <Button
                    size="xs"
                    variant="ghost-destructive"
                    disabled={busy}
                    onClick={() => void removeAuth(provider)}
                    aria-label={gt("Remove {provider} credentials", { provider: provider.label })}
                  >
                    <Trash2Icon className="size-3.5" aria-hidden />
                  </Button>
                ) : null}
              </div>
            }
          >
            {session ? (
              <div className="mt-2 mb-2 space-y-2 rounded-lg border border-border/60 bg-muted/30 p-3 text-xs">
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
                          onClick={() => void copyCode(provider.id, session.userCode ?? "")}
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
                  <pre className="max-h-24 overflow-y-auto rounded-md bg-background/70 p-2 font-mono text-2xs text-muted-foreground whitespace-pre-wrap break-all">
                    {session.outputTail}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </SettingsRow>
        );
      })}
    </>
  );
}
