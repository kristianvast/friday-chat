import { T, useGT } from "gt-react";
import { DownloadIcon, ExternalLinkIcon, SearchIcon } from "lucide-react";

import type { FridayPiPackageSearchResult } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Spinner } from "../../ui/spinner";
import { SettingsRow } from "../settingsLayout";
import { FridayEmptyRow, openExternalUrl } from "./fridayShared";

export function PiPackageCatalogSection({
  query,
  onQueryChange,
  searching,
  searchError,
  catalog,
  busyKey,
  settingsReadOnly,
  onSearch,
  onInstall,
}: {
  readonly query: string;
  readonly onQueryChange: (next: string) => void;
  readonly searching: boolean;
  readonly searchError: string | null;
  readonly catalog: FridayPiPackageSearchResult | null;
  readonly busyKey: string | null;
  readonly settingsReadOnly: boolean;
  readonly onSearch: () => void;
  readonly onInstall: (packageName: string) => void;
}) {
  const gt = useGT();

  return (
    <>
      <div className="border-t border-border/60 bg-muted/20 px-3 py-2 sm:px-4">
        <p className="text-xs font-medium text-foreground">
          <T>Find more Pi packages</T>
        </p>
        <p className="text-2xs text-muted-foreground">
          <T>
            Searches npm packages tagged with pi-package. Extensions execute with full host access;
            review packages before installing.
          </T>
        </p>
      </div>

      <div className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:px-4">
        <InputGroup className="sm:flex-1">
          <InputGroupAddon align="inline-start">
            <SearchIcon className="size-3.5" aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            size="compact"
            value={query}
            placeholder={gt("Search npm pi-package catalog (leave empty for popular)...")}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onSearch();
            }}
            aria-label={gt("Search Pi packages on npm")}
          />
        </InputGroup>
        <Button size="compact" variant="outline" disabled={searching} onClick={onSearch}>
          {searching ? <Spinner size="xs" /> : <SearchIcon className="size-3.5" aria-hidden />}
          <T>Find packages</T>
        </Button>
      </div>

      {searchError ? (
        <div className="px-3 pb-3 text-xs text-destructive-foreground sm:px-4">{searchError}</div>
      ) : null}

      {catalog ? (
        catalog.packages.length === 0 ? (
          <FridayEmptyRow
            title={gt("No matching Pi packages found")}
            description={gt(
              "Try a broader term or search with an empty query for popular packages.",
            )}
          />
        ) : (
          catalog.packages.map((item) => {
            const busy = busyKey === `install:${item.name}`;
            const npmUrl = item.npmUrl;
            return (
              <SettingsRow
                key={item.name}
                title={
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs">{item.name}</span>
                    {item.version ? (
                      <Badge variant="outline" size="sm">
                        {item.version}
                      </Badge>
                    ) : null}
                    {item.publisher ? (
                      <span className="text-2xs font-normal text-muted-foreground">
                        {item.publisher}
                      </span>
                    ) : null}
                  </span>
                }
                description={item.description || gt("No package description provided.")}
                control={
                  <div className="flex items-center gap-1.5">
                    {npmUrl ? (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        onClick={() => openExternalUrl(npmUrl)}
                        aria-label={gt("Open {name} on npm", { name: item.name })}
                      >
                        <ExternalLinkIcon className="size-3.5" aria-hidden />
                      </Button>
                    ) : null}
                    {item.installed ? (
                      <Badge variant="success" size="sm">
                        <T>Installed</T>
                      </Badge>
                    ) : (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || settingsReadOnly}
                        onClick={() => onInstall(item.name)}
                      >
                        {busy ? (
                          <Spinner size="xs" />
                        ) : (
                          <DownloadIcon className="size-3" aria-hidden />
                        )}
                        <T>Install</T>
                      </Button>
                    )}
                  </div>
                }
              />
            );
          })
        )
      ) : null}
    </>
  );
}
