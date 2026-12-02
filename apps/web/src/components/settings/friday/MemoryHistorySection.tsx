import { T, useGT, Var } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  GitCommitHorizontalIcon,
  HistoryIcon,
} from "lucide-react";
import { useState } from "react";

import type { FridayMemoryCommit } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../ui/collapsible";
import { SettingsSection } from "../settingsLayout";

function formatCommitDate(raw: string): string {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function MemoryHistorySection({
  commits,
}: {
  readonly commits: readonly FridayMemoryCommit[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);

  return (
    <SettingsSection
      title={gt("Recent Git History")}
      icon={<HistoryIcon className="size-4 text-muted-foreground" aria-hidden />}
      headerAction={
        <Badge variant="outline" size="sm">
          <T>
            <Var>{commits.length}</Var> commits
          </T>
        </Badge>
      }
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex w-full items-center justify-between px-3 py-2.5 text-left text-xs font-medium text-foreground hover:bg-accent/40 sm:px-4">
          <span className="flex items-center gap-2">
            {open ? (
              <ChevronDownIcon className="size-3.5 text-muted-foreground" aria-hidden />
            ) : (
              <ChevronRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
            )}
            <span>{open ? <T>Hide commit log</T> : <T>Show recent memory commits</T>}</span>
          </span>
          <span className="text-muted-foreground">
            <T>Latest 20</T>
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          {commits.length === 0 ? (
            <p className="border-t border-border/50 px-3 py-3 text-xs text-muted-foreground sm:px-4">
              <T>No Git commits found for this memory store.</T>
            </p>
          ) : (
            <ul className="divide-y divide-border/50 border-t border-border/50">
              {commits.map((commit) => (
                <li
                  key={commit.hash}
                  className="flex flex-col gap-1 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-4"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <GitCommitHorizontalIcon
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                      {commit.hash.slice(0, 7)}
                    </span>
                    <span className="truncate font-medium text-foreground">{commit.subject}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-2xs text-muted-foreground">
                    <span>{commit.author}</span>
                    <span className="tabular-nums">{formatCommitDate(commit.date)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CollapsiblePanel>
      </Collapsible>
    </SettingsSection>
  );
}
