import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  fridayApi,
  type FridayMemoryCommit,
  type FridayMemorySearchHit,
  type FridayMemoryTreeEntry,
} from "../../../lib/fridayApi";
import { toastManager } from "../../ui/toast";
import { asyncResultError, errorMessage, useFridayRead } from "./fridayShared";

interface LoadedStoreData {
  readonly storeId: string;
  readonly tree: readonly FridayMemoryTreeEntry[];
  readonly commits: readonly FridayMemoryCommit[];
}

interface LoadedFileData {
  readonly storeId: string;
  readonly path: string;
  readonly content: string;
}

export function useMemoryWorkspace() {
  const gt = useGT();
  const [selectedStoreId, setSelectedStoreId] = useState("");
  const [storeTick, setStoreTick] = useState(0);
  const [fileTick, setFileTick] = useState(0);
  const [preferredPath, setPreferredPath] = useState<string | null>(null);
  const [savedContent, setSavedContent] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [syncedFile, setSyncedFile] = useState<LoadedFileData | null>(null);
  const [commitsOverride, setCommitsOverride] = useState<{
    readonly storeId: string;
    readonly commits: readonly FridayMemoryCommit[];
  } | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<readonly FridayMemorySearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [storesResult, refreshStores] = useFridayRead("memory-stores", () =>
    fridayApi.listMemoryStores(),
  );
  const stores = AsyncResult.isSuccess(storesResult) ? storesResult.value : null;
  const loadingStores = storesResult.waiting || AsyncResult.isInitial(storesResult);
  const storesError = asyncResultError(storesResult, gt("Could not load memory stores."));

  const storeId =
    selectedStoreId && stores?.some((s) => s.id === selectedStoreId)
      ? selectedStoreId
      : (stores?.[0]?.id ?? "");

  const [storeDataResult] = useFridayRead(
    storeId ? `${storeId}:${storeTick}` : "",
    async (): Promise<LoadedStoreData | null> => {
      if (!storeId) return null;
      const [nextTree, nextHistory] = await Promise.all([
        fridayApi.listMemoryTree(storeId),
        fridayApi.getMemoryHistory(storeId).catch(() => [] as readonly FridayMemoryCommit[]),
      ]);
      return { storeId, tree: nextTree, commits: nextHistory };
    },
  );

  const storeData =
    AsyncResult.isSuccess(storeDataResult) && storeDataResult.value?.storeId === storeId
      ? storeDataResult.value
      : null;
  const loadingTree =
    Boolean(storeId) && (storeDataResult.waiting || AsyncResult.isInitial(storeDataResult));
  const tree = storeData?.tree ?? [];
  const commits =
    commitsOverride?.storeId === storeId ? commitsOverride.commits : (storeData?.commits ?? []);

  const firstFile = tree.find((entry) => entry.type === "file")?.path ?? null;
  const selectedPath =
    preferredPath && tree.some((entry) => entry.type === "file" && entry.path === preferredPath)
      ? preferredPath
      : firstFile;

  const [fileResult] = useFridayRead(
    storeId && selectedPath ? `${storeId}:${selectedPath}:${fileTick}` : "",
    async (): Promise<LoadedFileData | null> => {
      if (!storeId || !selectedPath) return null;
      const file = await fridayApi.readMemoryFile(storeId, selectedPath);
      return { storeId, path: selectedPath, content: file.content };
    },
  );

  const loadedFile = AsyncResult.isSuccess(fileResult) ? fileResult.value : null;
  if (loadedFile !== null && loadedFile !== syncedFile) {
    setSyncedFile(loadedFile);
    setSavedContent(loadedFile.content);
    setDraftContent(loadedFile.content);
  }
  const loadingFile =
    Boolean(storeId && selectedPath) && (fileResult.waiting || AsyncResult.isInitial(fileResult));

  const setStoreId = (nextStoreId: string) => {
    setSelectedStoreId(nextStoreId);
    setPreferredPath(null);
    setSearchHits(null);
    setCommitsOverride(null);
  };

  const loadStores = () => {
    refreshStores();
  };

  const openFile = (targetStoreId: string, path: string) => {
    if (targetStoreId !== storeId) setSelectedStoreId(targetStoreId);
    setPreferredPath(path);
    setFileTick((prev) => prev + 1);
  };

  const loadStoreData = (targetStoreId: string, preservePath?: string | null) => {
    if (!targetStoreId) return;
    if (targetStoreId !== storeId) setSelectedStoreId(targetStoreId);
    if (preservePath !== undefined) setPreferredPath(preservePath);
    setSearchHits(null);
    setCommitsOverride(null);
    setStoreTick((prev) => prev + 1);
    setFileTick((prev) => prev + 1);
  };

  const runSearch = async () => {
    const q = searchQuery.trim();
    if (!storeId || !q) {
      setSearchHits(null);
      return;
    }
    setSearching(true);
    try {
      setSearchHits(await fridayApi.searchMemory(storeId, q));
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Memory search failed"),
        description: errorMessage(err, gt("Search failed.")),
      });
    }
    setSearching(false);
  };

  const saveCurrentFile = async () => {
    if (!storeId || !selectedPath) return;
    setSavingFile(true);
    try {
      await fridayApi.writeMemoryFile(storeId, selectedPath, draftContent);
      setSavedContent(draftContent);
      toastManager.add({
        type: "success",
        title: gt("Saved {path}.", { path: selectedPath }),
      });
      const currentStoreId = storeId;
      void fridayApi
        .getMemoryHistory(currentStoreId)
        .then((nextCommits) =>
          setCommitsOverride({ storeId: currentStoreId, commits: nextCommits }),
        )
        .catch(() => undefined);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not save note"),
        description: errorMessage(err, gt("Save failed.")),
      });
    }
    setSavingFile(false);
  };

  const createNote = async (rawPath: string) => {
    if (!storeId) return false;
    const raw = rawPath.trim().replace(/^\/+/, "");
    if (!raw) return false;
    const path = /\.(md|markdown)$/i.test(raw) ? raw : `${raw}.md`;
    setSavingFile(true);
    let created = false;
    try {
      const title =
        path
          .split("/")
          .pop()
          ?.replace(/\.(md|markdown)$/i, "") ?? "Note";
      await fridayApi.writeMemoryFile(storeId, path, `# ${title}\n\n`);
      toastManager.add({
        type: "success",
        title: gt("Created {path}.", { path }),
      });
      loadStoreData(storeId, path);
      created = true;
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not create note"),
        description: errorMessage(
          err,
          gt("Ensure the parent directory exists and path ends in .md."),
        ),
      });
    }
    setSavingFile(false);
    return created;
  };

  return {
    stores,
    storeId,
    setStoreId,
    loadingStores,
    storesError,
    tree,
    commits,
    loadingTree,
    selectedPath,
    draftContent,
    setDraftContent,
    dirty: selectedPath !== null && draftContent !== savedContent,
    loadingFile,
    savingFile,
    searchQuery,
    setSearchQuery,
    searchHits,
    setSearchHits,
    searching,
    loadStores,
    loadStoreData,
    openFile,
    runSearch,
    saveCurrentFile,
    createNote,
  };
}
