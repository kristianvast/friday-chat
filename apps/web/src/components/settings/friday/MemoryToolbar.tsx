import { T, useGT } from "gt-react";
import { SearchIcon } from "lucide-react";

import type { FridayMemoryStore } from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";

export function MemoryToolbar({
  stores,
  storeId,
  searchQuery,
  searching,
  showNewNote,
  newNotePath,
  savingFile,
  onStoreChange,
  onSearchQueryChange,
  onRunSearch,
  onNewNotePathChange,
  onCreateNote,
  onCancelNewNote,
}: {
  readonly stores: readonly FridayMemoryStore[];
  readonly storeId: string;
  readonly searchQuery: string;
  readonly searching: boolean;
  readonly showNewNote: boolean;
  readonly newNotePath: string;
  readonly savingFile: boolean;
  readonly onStoreChange: (storeId: string) => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onRunSearch: () => void;
  readonly onNewNotePathChange: (path: string) => void;
  readonly onCreateNote: () => void;
  readonly onCancelNewNote: () => void;
}) {
  const gt = useGT();
  const activeStore = stores.find((item) => item.id === storeId) ?? null;

  return (
    <>
      <div className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:px-4">
        <Select
          value={storeId}
          onValueChange={(value) => {
            if (value) onStoreChange(value);
          }}
        >
          <SelectTrigger size="compact" className="sm:w-64" aria-label={gt("Memory store")}>
            <SelectValue>
              {activeStore
                ? `${activeStore.kind === "omo" ? "OmO" : "Friday"} · ${activeStore.name}`
                : gt("Select store")}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {stores.map((store) => (
              <SelectItem key={store.id} value={store.id}>
                <span className="flex items-center gap-2">
                  <Badge variant={store.kind === "friday" ? "success" : "secondary"} size="sm">
                    {store.kind === "omo" ? <T>OmO</T> : <T>MemFS</T>}
                  </Badge>
                  <span>{store.name}</span>
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>

        <div className="flex flex-1 items-center gap-1.5">
          <InputGroup className="flex-1">
            <InputGroupAddon align="inline-start">
              <SearchIcon className="size-3.5" aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              size="compact"
              value={searchQuery}
              placeholder={gt("Search Markdown notes...")}
              onChange={(event) => onSearchQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") onRunSearch();
              }}
              aria-label={gt("Search memory")}
            />
          </InputGroup>
          <Button
            size="compact"
            variant="outline"
            disabled={searching || !searchQuery.trim()}
            onClick={onRunSearch}
          >
            {searching ? <Spinner size="xs" /> : <T>Search</T>}
          </Button>
        </div>
      </div>

      {showNewNote ? (
        <div className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:px-4">
          <Input
            size="compact"
            font="mono"
            value={newNotePath}
            placeholder={gt("note.md or notes/topic.md")}
            onChange={(event) => onNewNotePathChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onCreateNote();
            }}
            className="sm:flex-1"
            aria-label={gt("New note path")}
          />
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="compact"
              disabled={savingFile || !newNotePath.trim()}
              onClick={onCreateNote}
            >
              <T>Create</T>
            </Button>
            <Button size="compact" variant="ghost" onClick={onCancelNewNote}>
              <T>Cancel</T>
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
