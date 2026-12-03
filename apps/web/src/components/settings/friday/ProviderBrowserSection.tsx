import { T, useGT, Var } from "gt-react";
import { KeyRoundIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import type {
  FridayAuthProvider,
  FridayCodexBarProviderUsage,
  FridayCustomServer,
  FridayOmoModel,
} from "../../../lib/fridayApi";
import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { SettingsSection } from "../settingsLayout";
import { classifyProviderGroup, providerInitials, type ProviderGroup } from "./modelRouting.logic";
import { ProviderDetailPane, providerStatusText } from "./ProviderDetailPane";

const GROUP_ORDER: readonly ProviderGroup[] = ["subscriptions", "api_keys", "gateways"] as const;

const CODEXBAR_PROVIDER_MAP: Readonly<Record<string, string>> = {
  "anthropic-subscription": "claude",
  "chatgpt-subscription": "codex",
  google: "google-api",
};

export function ProviderBrowserSection({
  providers,
  customServers,
  models,
  favorites,
  codexBarUsage,
  savingFavorites,
  onToggleFavorite,
  onAuthChanged,
  onRefresh,
}: {
  readonly providers: readonly FridayAuthProvider[];
  readonly customServers: readonly FridayCustomServer[];
  readonly models: readonly FridayOmoModel[];
  readonly favorites: readonly string[];
  readonly codexBarUsage: readonly FridayCodexBarProviderUsage[];
  readonly savingFavorites: boolean;
  readonly onToggleFavorite: (slug: string) => void;
  readonly onAuthChanged: () => void;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const customIds = new Set(customServers.map((server) => server.id));
  const modelsByProvider = new Map<string, FridayOmoModel[]>();
  for (const model of models) {
    const bucket = modelsByProvider.get(model.provider);
    if (bucket) bucket.push(model);
    else modelsByProvider.set(model.provider, [model]);
  }

  const allProviders: FridayAuthProvider[] = [...providers];
  const knownIds = new Set(providers.map((p) => p.id));
  for (const providerId of modelsByProvider.keys()) {
    if (!knownIds.has(providerId)) {
      allProviders.push({
        id: providerId,
        label: providerId,
        connected: true,
        authType: "custom",
        accountLabel: null,
        maskedKey: null,
      });
    }
  }

  const query = search.trim().toLowerCase();
  const filtered = query
    ? allProviders.filter(
        (provider) =>
          provider.label.toLowerCase().includes(query) || provider.id.toLowerCase().includes(query),
      )
    : allProviders;

  const grouped: Record<ProviderGroup, FridayAuthProvider[]> = {
    subscriptions: [],
    api_keys: [],
    gateways: [],
  };
  for (const provider of filtered) {
    grouped[classifyProviderGroup(provider, customIds)].push(provider);
  }

  const groupLabels: Readonly<Record<ProviderGroup, string>> = {
    subscriptions: gt("Subscriptions"),
    api_keys: gt("API keys"),
    gateways: gt("Gateways"),
  };

  const activeProvider =
    filtered.find((p) => p.id === selectedId) ??
    allProviders.find((p) => p.id === selectedId) ??
    filtered[0] ??
    allProviders[0] ??
    null;

  const usageByProvider = new Map(codexBarUsage.map((entry) => [entry.provider, entry]));
  const activeUsageHint = activeProvider
    ? usageByProvider.get(CODEXBAR_PROVIDER_MAP[activeProvider.id] ?? activeProvider.id)
    : undefined;

  return (
    <SettingsSection
      title={gt("Provider connections & models")}
      icon={<KeyRoundIcon className="size-4 text-muted-foreground" aria-hidden />}
      headerAction={
        <Button size="xs" variant="ghost" onClick={onRefresh}>
          <RefreshCwIcon className="size-3" aria-hidden />
          <T>Refresh</T>
        </Button>
      }
    >
      <div className="flex flex-col lg:flex-row">
        <div className="flex w-full shrink-0 flex-col border-b border-border/50 lg:w-72 lg:border-r lg:border-b-0">
          <div className="border-b border-border/50 p-3">
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                value={search}
                placeholder={gt("Search providers")}
                onChange={(event) => setSearch(event.target.value)}
                aria-label={gt("Search providers")}
              />
            </InputGroup>
          </div>

          <div className="max-h-96 space-y-3 overflow-y-auto p-2 lg:max-h-[34rem]">
            {filtered.length === 0 ? (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                <T>No providers match that search.</T>
              </p>
            ) : (
              GROUP_ORDER.map((group) => {
                const items = grouped[group];
                if (items.length === 0) return null;
                return (
                  <div key={group} className="space-y-1">
                    <div className="px-2 pt-1 text-2xs font-medium text-muted-foreground">
                      {groupLabels[group]}
                    </div>
                    <div className="space-y-0.5" role="listbox" aria-label={groupLabels[group]}>
                      {items.map((provider) => {
                        const selected = activeProvider?.id === provider.id;
                        const status = providerStatusText(provider, gt);
                        const count = modelsByProvider.get(provider.id)?.length ?? 0;
                        return (
                          <button
                            key={provider.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => setSelectedId(provider.id)}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                              selected ? "bg-accent text-foreground" : "hover:bg-accent/50",
                            )}
                          >
                            <span
                              aria-hidden
                              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-2xs font-semibold text-foreground"
                            >
                              {providerInitials(provider.id, provider.label)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-foreground">
                                {provider.label}
                              </div>
                              <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                                <span
                                  className={cn(
                                    "truncate",
                                    provider.connected && "text-success-foreground",
                                  )}
                                >
                                  {status.label}
                                </span>
                                <span aria-hidden>·</span>
                                <span className="shrink-0 tabular-nums">
                                  <T>
                                    <Var>{count}</Var> models
                                  </T>
                                </span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {activeProvider ? (
          <ProviderDetailPane
            key={activeProvider.id}
            provider={activeProvider}
            models={modelsByProvider.get(activeProvider.id) ?? []}
            favorites={favorites}
            {...(activeUsageHint ? { usageHint: activeUsageHint } : {})}
            savingFavorites={savingFavorites}
            onToggleFavorite={onToggleFavorite}
            onAuthChanged={onAuthChanged}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
            <T>Select a provider to inspect its connection and models.</T>
          </div>
        )}
      </div>
    </SettingsSection>
  );
}
