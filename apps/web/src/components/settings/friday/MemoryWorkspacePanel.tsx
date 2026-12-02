import { T, useGT } from "gt-react";
import { BookOpenIcon, FilePlus2Icon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { SettingsPageContainer, SettingsSection } from "../settingsLayout";
import { FridayEmptyRow, FridayErrorRow, FridayLoadingRow } from "./fridayShared";
import { MemoryEditorPane } from "./MemoryEditorPane";
import { MemoryFileTree } from "./MemoryFileTree";
import { MemoryHistorySection } from "./MemoryHistorySection";
import { MemoryToolbar } from "./MemoryToolbar";
import { useMemoryWorkspace } from "./useMemoryWorkspace";

export function MemoryWorkspacePanel() {
  const gt = useGT();
  const ws = useMemoryWorkspace();
  const [monospace, setMonospace] = useState(true);
  const [showNewNote, setShowNewNote] = useState(false);
  const [newNotePath, setNewNotePath] = useState("");

  const handleCreateNote = async () => {
    const ok = await ws.createNote(newNotePath);
    if (ok) {
      setNewNotePath("");
      setShowNewNote(false);
    }
  };

  return (
    <SettingsPageContainer width="wide">
      <SettingsSection
        title={gt("Memory Workspace")}
        icon={<BookOpenIcon className="size-4 text-muted-foreground" aria-hidden />}
        headerAction={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={!ws.storeId}
              onClick={() => setShowNewNote((prev) => !prev)}
            >
              <FilePlus2Icon className="size-3" aria-hidden />
              <T>New note</T>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={!ws.storeId || ws.loadingTree}
              onClick={() => void ws.loadStoreData(ws.storeId, ws.selectedPath)}
            >
              {ws.loadingTree ? (
                <Spinner size="xs" />
              ) : (
                <RefreshCwIcon className="size-3" aria-hidden />
              )}
              <T>Refresh</T>
            </Button>
          </div>
        }
      >
        {ws.loadingStores && !ws.stores ? (
          <FridayLoadingRow label={gt("Discovering memory stores...")} />
        ) : ws.storesError && !ws.stores ? (
          <FridayErrorRow message={ws.storesError} onRetry={() => void ws.loadStores()} />
        ) : !ws.stores || ws.stores.length === 0 ? (
          <FridayEmptyRow
            title={gt("No memory stores found")}
            description={gt(
              "Neither an OmO Agent Memory repository nor a Friday MemFS folder exists yet.",
            )}
          />
        ) : (
          <>
            <MemoryToolbar
              stores={ws.stores}
              storeId={ws.storeId}
              searchQuery={ws.searchQuery}
              searching={ws.searching}
              showNewNote={showNewNote}
              newNotePath={newNotePath}
              savingFile={ws.savingFile}
              onStoreChange={ws.setStoreId}
              onSearchQueryChange={ws.setSearchQuery}
              onRunSearch={() => void ws.runSearch()}
              onNewNotePathChange={setNewNotePath}
              onCreateNote={() => void handleCreateNote()}
              onCancelNewNote={() => setShowNewNote(false)}
            />
            <div className="grid grid-cols-1 divide-y divide-border/50 lg:grid-cols-[17rem_minmax(0,1fr)] lg:divide-x lg:divide-y-0">
              <div className="min-w-0">
                <MemoryFileTree
                  entries={ws.tree}
                  loading={ws.loadingTree}
                  selectedPath={ws.selectedPath}
                  searchHits={ws.searchHits}
                  searching={ws.searching}
                  onSelectFile={(path) => void ws.openFile(ws.storeId, path)}
                  onClearSearch={() => {
                    ws.setSearchHits(null);
                    ws.setSearchQuery("");
                  }}
                />
              </div>
              <MemoryEditorPane
                selectedPath={ws.selectedPath}
                draftContent={ws.draftContent}
                dirty={ws.dirty}
                loading={ws.loadingFile}
                saving={ws.savingFile}
                monospace={monospace}
                onToggleMonospace={() => setMonospace((prev) => !prev)}
                onChange={ws.setDraftContent}
                onSave={() => void ws.saveCurrentFile()}
              />
            </div>
          </>
        )}
      </SettingsSection>

      {ws.storeId ? <MemoryHistorySection commits={ws.commits} /> : null}
    </SettingsPageContainer>
  );
}
