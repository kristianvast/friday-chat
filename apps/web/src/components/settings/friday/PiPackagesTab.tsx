import { T, useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { use, useState } from "react";

import {
  type FridayExtensionEntry,
  type FridayPiPackageEntry,
  type FridayPiPackageSearchResult,
} from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsRow } from "../settingsLayout";
import { errorMessage, FridayEmptyRow } from "./fridayShared";
import { PiPackageCatalogSection } from "./PiPackageCatalogSection";
import { FridayToolsApiContext } from "./fridayToolsApiContext";

export function PiPackagesTab({
  packages,
  extensions,
  settingsReadOnly,
  filtered,
  onChanged,
}: {
  readonly packages: readonly FridayPiPackageEntry[];
  readonly extensions: readonly FridayExtensionEntry[];
  readonly settingsReadOnly: boolean;
  readonly filtered: boolean;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const api = use(FridayToolsApiContext);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<FridayPiPackageSearchResult | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const runSearch = async () => {
    setSearching(true);
    setSearchError(null);
    try {
      const result = await api.searchPiPackages(catalogQuery.trim() || undefined);
      setCatalog(result);
    } catch (error) {
      setSearchError(errorMessage(error, gt("Could not search the npm Pi package catalog.")));
    }
    setSearching(false);
  };

  const installPackage = async (packageName: string) => {
    setBusyKey(`install:${packageName}`);
    try {
      await api.installPiPackage({ packageName });
      toastManager.add({
        type: "success",
        title: gt("Installed {name}.", { name: packageName }),
        description: gt("Changes apply to new sessions."),
      });
      setCatalog((prev) =>
        prev
          ? {
              ...prev,
              packages: prev.packages.map((item) =>
                item.name === packageName ? { ...item, installed: true } : item,
              ),
            }
          : prev,
      );
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not install {name}", { name: packageName }),
        description: errorMessage(error, gt("Package installation failed.")),
      });
    }
    setBusyKey(null);
  };

  const removePackage = async (pkg: FridayPiPackageEntry) => {
    setBusyKey(`remove:${pkg.source}`);
    try {
      await api.removePiPackage({ source: pkg.source });
      toastManager.add({
        type: "success",
        title: gt("Removed {name}.", { name: pkg.name }),
      });
      setCatalog((prev) =>
        prev
          ? {
              ...prev,
              packages: prev.packages.map((item) =>
                item.name === pkg.name ? { ...item, installed: false } : item,
              ),
            }
          : prev,
      );
      onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not remove {name}", { name: pkg.name }),
        description: errorMessage(error, gt("Package removal failed.")),
      });
    }
    setBusyKey(null);
  };

  return (
    <>
      <div className="border-t border-border/60 bg-muted/20 px-3 py-2 sm:px-4">
        <p className="text-xs font-medium text-foreground">
          <T>Installed Pi packages</T>
        </p>
        <p className="text-2xs text-muted-foreground">
          <T>Installed into the agent folder and registered in settings.json.</T>
        </p>
      </div>

      {packages.length === 0 ? (
        <FridayEmptyRow
          title={filtered ? gt("No packages match your filter") : gt("No Pi packages installed")}
          description={gt("Search the npm catalog below to install extensions, skills, or themes.")}
        />
      ) : (
        packages.map((pkg) => {
          const busy = busyKey === `remove:${pkg.source}`;
          return (
            <SettingsRow
              key={pkg.source}
              title={
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs">{pkg.name}</span>
                  {pkg.version ? (
                    <Badge variant="outline" size="sm">
                      {pkg.version}
                    </Badge>
                  ) : null}
                  <Badge variant="secondary" size="sm">
                    {pkg.kind}
                  </Badge>
                  {pkg.resources.map((resource) => (
                    <Badge key={resource} variant="outline" size="sm">
                      {resource}
                    </Badge>
                  ))}
                  {!pkg.installedOnDisk ? (
                    <Badge variant="warning" size="sm">
                      <T>Not on disk</T>
                    </Badge>
                  ) : null}
                </span>
              }
              description={
                pkg.description ?? <span className="font-mono text-2xs">{pkg.source}</span>
              }
              control={
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  disabled={busy || settingsReadOnly}
                  onClick={() => void removePackage(pkg)}
                  aria-label={gt("Remove {name}", { name: pkg.name })}
                >
                  {busy ? <Spinner size="xs" /> : <Trash2Icon className="size-3.5" aria-hidden />}
                </Button>
              }
            />
          );
        })
      )}

      {extensions.length > 0 ? (
        <>
          <div className="border-t border-border/60 bg-muted/20 px-3 py-2 sm:px-4">
            <p className="text-xs font-medium text-foreground">
              <T>Local extension files</T>
            </p>
            <p className="text-2xs text-muted-foreground">
              <T>Files placed directly in the agent extensions directory.</T>
            </p>
          </div>
          {extensions.map((extension) => (
            <SettingsRow
              key={extension.path}
              title={<span className="font-mono text-xs">{extension.name}</span>}
              description={<span className="font-mono text-2xs break-all">{extension.path}</span>}
            />
          ))}
        </>
      ) : null}

      <PiPackageCatalogSection
        query={catalogQuery}
        onQueryChange={setCatalogQuery}
        searching={searching}
        searchError={searchError}
        catalog={catalog}
        busyKey={busyKey}
        settingsReadOnly={settingsReadOnly}
        onSearch={() => void runSearch()}
        onInstall={(name) => void installPackage(name)}
      />
    </>
  );
}
