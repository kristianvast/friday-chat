import { T, useGT, Var } from "gt-react";
import { SearchIcon, StarIcon } from "lucide-react";
import { useState } from "react";

import type {
  FridayAuthProvider,
  FridayCodexBarProviderUsage,
  FridayOmoModel,
} from "../../../lib/fridayApi";
import { cn } from "../../../lib/utils";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { modelSlug, providerInitials } from "./modelRouting.logic";
import { ProviderConnectPanel } from "./ProviderConnectPanel";

export function providerStatusText(
  provider: FridayAuthProvider,
  gt: ReturnType<typeof useGT>,
): { readonly label: string; readonly variant: "success" | "secondary" } {
  if (!provider.connected) return { label: gt("Not connected"), variant: "secondary" };
  if (provider.authType === "api_key" && provider.maskedKey) {
    return { label: gt("Key saved"), variant: "success" };
  }
  return { label: gt("Connected"), variant: "success" };
}

export function ProviderDetailPane({
  provider,
  models,
  favorites,
  usageHint,
  savingFavorites,
  onToggleFavorite,
  onAuthChanged,
}: {
  readonly provider: FridayAuthProvider;
  readonly models: readonly FridayOmoModel[];
  readonly favorites: readonly string[];
  readonly usageHint?: FridayCodexBarProviderUsage;
  readonly savingFavorites: boolean;
  readonly onToggleFavorite: (slug: string) => void;
  readonly onAuthChanged: () => void;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLowerCase();
  const filteredModels = query
    ? models.filter(
        (item) =>
          (item.name ?? "").toLowerCase().includes(query) ||
          item.id.toLowerCase().includes(query) ||
          modelSlug(item).toLowerCase().includes(query),
      )
    : models;

  const status = providerStatusText(provider, gt);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-foreground"
          >
            {providerInitials(provider.id, provider.label)}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-medium text-foreground">{provider.label}</h3>
            <p className="truncate font-mono text-2xs text-muted-foreground">{provider.id}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={status.variant} size="sm">
            {status.label}
          </Badge>
          <span className="text-xs text-muted-foreground tabular-nums">
            <T>
              <Var>{models.length}</Var> models
            </T>
          </span>
        </div>
      </div>

      <ProviderConnectPanel
        provider={provider}
        {...(usageHint ? { usageHint } : {})}
        onChanged={onAuthChanged}
      />

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h4 className="text-xs font-medium text-foreground">
              <T>Models</T>
            </h4>
            <Badge variant="outline" size="sm">
              {filteredModels.length}
            </Badge>
          </div>
          <div className="w-full sm:w-52">
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                value={filter}
                placeholder={gt("Filter models")}
                onChange={(event) => setFilter(event.target.value)}
                aria-label={gt("Filter models")}
              />
            </InputGroup>
          </div>
        </div>

        {filteredModels.length === 0 ? (
          <p className="rounded-lg border border-border/40 bg-muted/20 px-3 py-4 text-center text-xs text-muted-foreground">
            {models.length === 0 ? (
              <T>No models reported for this provider yet.</T>
            ) : (
              <T>No models match that filter.</T>
            )}
          </p>
        ) : (
          <div className="max-h-72 divide-y divide-border/40 overflow-y-auto rounded-lg border border-border/50 bg-background/40">
            {filteredModels.map((item) => {
              const slug = modelSlug(item);
              const isFavorite = favorites.includes(slug);
              const displayName = item.name ?? item.id;
              return (
                <div
                  key={slug}
                  className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-accent/30"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-foreground">
                      {displayName}
                    </div>
                    <div className="truncate font-mono text-2xs text-muted-foreground">{slug}</div>
                  </div>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={savingFavorites}
                    aria-pressed={isFavorite}
                    aria-label={
                      isFavorite
                        ? gt("Remove {model} from favorites", { model: displayName })
                        : gt("Add {model} to favorites", { model: displayName })
                    }
                    onClick={() => onToggleFavorite(slug)}
                  >
                    <StarIcon
                      aria-hidden
                      className={cn(
                        "size-3.5",
                        isFavorite ? "fill-current text-foreground" : "text-muted-foreground",
                      )}
                    />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
