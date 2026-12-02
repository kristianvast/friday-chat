import { T, useGT, Var } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import type { FridayMemorySearchHit, FridayMemoryTreeEntry } from "../../../lib/fridayApi";
import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";

export function MemoryFileTree({
  entries,
  loading,
  selectedPath,
  searchHits,
  searching,
  onSelectFile,
  onClearSearch,
}: {
  readonly entries: readonly FridayMemoryTreeEntry[];
  readonly loading: boolean;
  readonly selectedPath: string | null;
  readonly searchHits: readonly FridayMemorySearchHit[] | null;
  readonly searching: boolean;
  readonly onSelectFile: (path: string) => void;
  readonly onClearSearch: () => void;
}) {
  const gt = useGT();
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set());

  const toggleDir = (path: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const isHiddenByCollapse = (path: string) => {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      if (collapsedDirs.has(parts.slice(0, i).join("/"))) return true;
    }
    return false;
  };

  if (searching) {
    return (
      <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
        <Spinner size="xs" tone="muted" />
        <span>
          <T>Searching notes...</T>
        </span>
      </div>
    );
  }

  if (searchHits !== null) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-border/50 px-3 py-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            <T>
              <Var>{searchHits.length}</Var> search hits
            </T>
          </span>
          <Button
            size="icon-micro"
            variant="ghost"
            onClick={onClearSearch}
            aria-label={gt("Clear search")}
          >
            <XIcon className="size-3" aria-hidden />
          </Button>
        </div>
        {searchHits.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">
            <T>No matching lines found.</T>
          </p>
        ) : (
          <ul className="max-h-[30rem] flex-1 divide-y divide-border/40 overflow-y-auto p-1">
            {searchHits.map((hit) => (
              <li key={`${hit.path}:${hit.line}:${hit.snippet}`}>
                <button
                  type="button"
                  onClick={() => onSelectFile(hit.path)}
                  className={cn(
                    "w-full rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    selectedPath === hit.path && "bg-accent text-accent-foreground",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-2xs font-medium text-foreground">
                      {hit.path}
                    </span>
                    <span className="shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                      L{hit.line}
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-2xs text-muted-foreground">
                    {hit.snippet}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (loading && entries.length === 0) {
    return (
      <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
        <Spinner size="xs" tone="muted" />
        <span>
          <T>Loading files...</T>
        </span>
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <p className="p-3 text-xs text-muted-foreground">
        <T>No Markdown files in this store yet.</T>
      </p>
    );
  }

  return (
    <ul className="max-h-[32rem] space-y-0.5 overflow-y-auto p-1.5">
      {entries.map((entry) => {
        if (isHiddenByCollapse(entry.path)) return null;
        const parts = entry.path.split("/");
        const depth = parts.length - 1;
        const label = parts[parts.length - 1] ?? entry.path;
        const collapsed = collapsedDirs.has(entry.path);
        const paddingLeft = `${depth * 0.75 + 0.5}rem`;

        if (entry.type === "directory") {
          return (
            <li key={entry.path}>
              <button
                type="button"
                onClick={() => toggleDir(entry.path)}
                style={{ paddingLeft }}
                className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs font-medium text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                {collapsed ? (
                  <ChevronRightIcon className="size-3 shrink-0" aria-hidden />
                ) : (
                  <ChevronDownIcon className="size-3 shrink-0" aria-hidden />
                )}
                {collapsed ? (
                  <FolderIcon className="size-3.5 shrink-0" aria-hidden />
                ) : (
                  <FolderOpenIcon className="size-3.5 shrink-0" aria-hidden />
                )}
                <span className="truncate">{label}</span>
              </button>
            </li>
          );
        }

        const active = selectedPath === entry.path;
        return (
          <li key={entry.path}>
            <button
              type="button"
              onClick={() => onSelectFile(entry.path)}
              style={{ paddingLeft }}
              className={cn(
                "flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                active ? "bg-accent font-medium text-accent-foreground" : "text-foreground/85",
              )}
            >
              <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate font-mono text-2xs">{label}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
