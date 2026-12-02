import { T, useGT } from "gt-react";
import { Code2Icon, SaveIcon } from "lucide-react";

import { cn } from "../../../lib/utils";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { FridayLoadingRow } from "./fridayShared";

export function MemoryEditorPane({
  selectedPath,
  draftContent,
  dirty,
  loading,
  saving,
  monospace,
  onToggleMonospace,
  onChange,
  onSave,
}: {
  readonly selectedPath: string | null;
  readonly draftContent: string;
  readonly dirty: boolean;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly monospace: boolean;
  readonly onToggleMonospace: () => void;
  readonly onChange: (content: string) => void;
  readonly onSave: () => void;
}) {
  const gt = useGT();

  if (!selectedPath) {
    return (
      <div className="flex min-w-0 flex-col p-3 sm:p-4">
        <p className="py-12 text-center text-xs text-muted-foreground">
          <T>Select a Markdown note from the tree or create a new note.</T>
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col p-3 sm:p-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-xs font-medium text-foreground">
            {selectedPath}
          </span>
          {dirty ? (
            <Badge variant="warning" size="sm">
              <T>Unsaved</T>
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="xs"
            variant={monospace ? "secondary" : "outline"}
            onClick={onToggleMonospace}
            aria-pressed={monospace}
          >
            <Code2Icon className="size-3" aria-hidden />
            <T>Monospace</T>
          </Button>
          <Button size="xs" variant="default" disabled={!dirty || saving} onClick={onSave}>
            {saving ? <Spinner size="xs" /> : <SaveIcon className="size-3" aria-hidden />}
            <T>Save</T>
          </Button>
        </div>
      </div>

      {loading ? (
        <FridayLoadingRow label={gt("Loading {path}...", { path: selectedPath })} />
      ) : (
        <textarea
          value={draftContent}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              if (dirty && !saving) onSave();
            }
          }}
          className={cn(
            "min-h-[24rem] max-h-[34rem] w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm leading-relaxed text-foreground shadow-xs/5 outline-none wrap-anywhere focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/24 focus-visible:ring-inset dark:bg-input/32",
            monospace && "font-mono text-xs",
          )}
          aria-label={gt("Markdown editor for {path}", { path: selectedPath })}
        />
      )}
    </div>
  );
}
