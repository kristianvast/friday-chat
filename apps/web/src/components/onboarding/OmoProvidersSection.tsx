import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LogInIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { m } from "../../i18n/messages";
import { fridayApi, type FridayAuthProvider, type FridayOAuthSession } from "../../lib/fridayApi";
import { cn } from "../../lib/utils";
import {
  asyncResultError,
  errorMessage,
  openExternalUrl,
  useFridayRead,
} from "../settings/friday/fridayShared";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { FRIDAY_CLOUD_PROVIDER_ID, FridayCloudCard } from "./FridayCloudCard";

export interface OmoProvidersState {
  readonly providers: readonly FridayAuthProvider[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly refresh: () => void;
}

export function useOmoAuthProviders(): OmoProvidersState {
  const [result, refresh] = useFridayRead("welcome-auth-providers", () =>
    fridayApi.listAuthProviders(),
  );
  const providers = AsyncResult.isSuccess(result) ? result.value : [];
  const loading = result.waiting || AsyncResult.isInitial(result);
  const error = asyncResultError(result, "Could not load OmO providers.");
  return { providers, loading, error, refresh };
}

function RowIcon({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
      {children}
    </span>
  );
}

export function OmoProvidersSection({ state }: { readonly state: OmoProvidersState }) {
  const gt = useGT();
  const [sessions, setSessions] = useState<Readonly<Record<string, FridayOAuthSession>>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openKeyId, setOpenKeyId] = useState<string | null>(null);
  const [draftKeys, setDraftKeys] = useState<Readonly<Record<string, string>>>({});
  const [apiKeysOpen, setApiKeysOpen] = useState(false);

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
                state.refresh();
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

  const fridayCloudConnected = state.providers.some(
    (provider) => provider.id === FRIDAY_CLOUD_PROVIDER_ID && provider.connected,
  );
  const visibleProviders = state.providers.filter(
    (provider) => provider.id !== FRIDAY_CLOUD_PROVIDER_ID,
  );
  const oauthProviders = visibleProviders.filter((provider) => provider.authType === "oauth");
  const apiKeyProviders = visibleProviders.filter((provider) => provider.authType !== "oauth");

  const startLogin = async (provider: FridayAuthProvider) => {
    setBusyId(provider.id);
    try {
      const session = await fridayApi.startOAuthLogin(provider.id);
      setSessions((prev) => ({ ...prev, [provider.id]: session }));
      if (session.url) openExternalUrl(session.url);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt("Could not start {provider} sign-in", { provider: provider.label }),
        description: errorMessage(cause, gt("OAuth launch failed.")),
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
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt("Could not cancel sign-in"),
        description: errorMessage(cause, gt("Cancel failed.")),
      });
    }
    setBusyId(null);
  };

  const saveApiKey = async (provider: FridayAuthProvider) => {
    const apiKey = (draftKeys[provider.id] ?? "").trim();
    if (!apiKey) return;
    setBusyId(provider.id);
    try {
      await fridayApi.saveApiKey({ providerId: provider.id, apiKey });
      setDraftKeys((prev) => ({ ...prev, [provider.id]: "" }));
      setOpenKeyId(null);
      toastManager.add({
        type: "success",
        title: gt("Saved {provider} API key.", { provider: provider.label }),
      });
      state.refresh();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt("Could not save {provider} key", { provider: provider.label }),
        description: errorMessage(cause, gt("Save failed.")),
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
      state.refresh();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt("Could not disconnect {provider}", { provider: provider.label }),
        description: errorMessage(cause, gt("Removal failed.")),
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

  if (state.loading && state.providers.length === 0) {
    return (
      <p className="text-sm leading-10 text-muted-foreground">
        <T>Checking providers…</T>
      </p>
    );
  }

  if (state.error !== null && state.providers.length === 0) {
    return (
      <div className="flex min-h-10 items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{state.error}</p>
        <Button size="xs" variant="outline" onClick={state.refresh}>
          <RefreshCwIcon className="size-3" aria-hidden />
          <T>Retry</T>
        </Button>
      </div>
    );
  }

  return (
    <div>
      <FridayCloudCard connected={fridayCloudConnected} />
      {oauthProviders.map((provider) => {
        const session = sessions[provider.id];
        const polling = session?.status === "running";
        const busy = busyId === provider.id;
        return (
          <div key={provider.id} className="py-1">
            <div className="flex min-h-10 items-center gap-3">
              <RowIcon>
                <LogInIcon className="size-4" aria-hidden />
              </RowIcon>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate text-sm text-foreground">{provider.label}</span>
                {provider.connected ? (
                  <Badge variant="success" size="sm">
                    <T>Connected</T>
                  </Badge>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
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
                    variant="outline"
                    disabled={busy}
                    onClick={() => void startLogin(provider)}
                  >
                    {busy ? <Spinner size="xs" /> : null}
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
            </div>
            {session ? (
              <div className="mt-1.5 mb-2 ml-8 space-y-2 rounded-lg border border-border/60 bg-muted/30 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {polling ? <Spinner size="xs" tone="muted" /> : null}
                    <span className="text-muted-foreground">{session.status}</span>
                    {session.userCode ? (
                      <span className="inline-flex items-center gap-1 font-mono text-foreground">
                        <T>
                          Code: <Var>{session.userCode}</Var>
                        </T>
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
                      <T>Open sign-in link</T>
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}

      <Collapsible open={apiKeysOpen} onOpenChange={setApiKeysOpen}>
        <CollapsibleTrigger className="group flex min-h-10 w-full items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <RowIcon>
            <PlusIcon className="size-4" />
          </RowIcon>
          <span
            className={cn(
              "text-sm group-hover:text-foreground",
              oauthProviders.some((provider) => provider.connected)
                ? "text-muted-foreground"
                : "text-foreground",
            )}
          >
            <T>Use an API key</T>
          </span>
          <ChevronDownIcon className="ml-auto size-4 text-muted-foreground group-data-panel-open:rotate-180" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="space-y-1 pt-1">
            {apiKeyProviders.map((provider) => {
              const busy = busyId === provider.id;
              const expanded = openKeyId === provider.id;
              const draft = draftKeys[provider.id] ?? "";
              return (
                <div key={provider.id}>
                  <div className="flex min-h-9 items-center gap-3">
                    <RowIcon>
                      <KeyRoundIcon className="size-4" aria-hidden />
                    </RowIcon>
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="truncate text-sm text-foreground">{provider.label}</span>
                      {provider.connected ? (
                        <Badge variant="success" size="sm">
                          <T>Connected</T>
                        </Badge>
                      ) : null}
                      {provider.maskedKey ? (
                        <span className="font-mono text-2xs text-muted-foreground">
                          {provider.maskedKey}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setOpenKeyId(expanded ? null : provider.id)}
                      >
                        {provider.maskedKey ? <T>Replace key</T> : <T>Add key</T>}
                      </Button>
                      {provider.maskedKey ? (
                        <Button
                          size="xs"
                          variant="ghost-destructive"
                          disabled={busy}
                          onClick={() => void removeAuth(provider)}
                          aria-label={gt("Remove {provider} API key", { provider: provider.label })}
                        >
                          <Trash2Icon className="size-3.5" aria-hidden />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {expanded ? (
                    <div className="mt-1.5 mb-2 ml-8 flex items-center gap-2">
                      <Input
                        size="compact"
                        font="mono"
                        type="password"
                        value={draft}
                        placeholder={gt("Paste API key…")}
                        onChange={(event) =>
                          setDraftKeys((prev) => ({ ...prev, [provider.id]: event.target.value }))
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && draft.trim().length > 0 && !busy) {
                            void saveApiKey(provider);
                          }
                        }}
                        className="flex-1"
                        aria-label={gt("{provider} API key", { provider: provider.label })}
                      />
                      <Button
                        size="compact"
                        variant="default"
                        disabled={busy || draft.trim().length === 0}
                        onClick={() => void saveApiKey(provider)}
                      >
                        {busy ? <Spinner size="xs" /> : null}
                        <T>Save</T>
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
