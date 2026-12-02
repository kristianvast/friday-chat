import { AsyncResult } from "effect/reactivity";
import { T, useGT, Var } from "gt-react";
import { RefreshCwIcon, SaveIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";

import {
  fridayApi,
  type FridayModelRouting,
  type FridayThinkingLevel,
} from "../../../lib/fridayApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsSection } from "../settingsLayout";
import {
  CategoryRoutingSection,
  writeAssignedModel,
  type AssignmentValue,
} from "./CategoryRoutingSection";
import { FavoriteModelsRow } from "./FavoriteModelsRow";
import {
  asyncResultError,
  errorMessage,
  FridayErrorRow,
  FridayLoadingRow,
  useFridayRead,
} from "./fridayShared";
import { ModelDefaultsRows } from "./ModelDefaultsRows";
import { ModelProfilesRow } from "./ModelProfilesSection";

export function ModelPadSection({ refreshKey }: { readonly refreshKey: number }) {
  const gt = useGT();
  const [reloadState, setReloadState] = useState({ tick: 0, forceRefresh: false });
  const [routingResult] = useFridayRead(
    `${refreshKey}:${reloadState.tick}:${reloadState.forceRefresh}`,
    () => fridayApi.getModelRouting(reloadState.forceRefresh),
  );
  const [syncedRouting, setSyncedRouting] = useState<FridayModelRouting | null>(null);
  const [saving, setSaving] = useState(false);
  const [defaultModel, setDefaultModel] = useState<string | null>(null);
  const [thinkingLevel, setThinkingLevel] = useState<FridayThinkingLevel | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Record<string, unknown>>>({});
  const [activeProfile, setActiveProfile] = useState<string | null>(null);
  const [categories, setCategories] = useState<Record<string, AssignmentValue>>({});
  const [agents, setAgents] = useState<Record<string, AssignmentValue>>({});
  const [dirty, setDirty] = useState(false);

  const loadedRouting = AsyncResult.isSuccess(routingResult) ? routingResult.value : null;
  if (loadedRouting !== null && loadedRouting !== syncedRouting) {
    setSyncedRouting(loadedRouting);
    setDefaultModel(loadedRouting.defaultModel ?? null);
    setThinkingLevel(loadedRouting.thinkingLevel ?? null);
    setFavorites([...(loadedRouting.favorites ?? [])]);
    const nextProfiles: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(loadedRouting.profiles ?? {})) nextProfiles[k] = { ...v };
    setProfiles(nextProfiles);
    setActiveProfile(loadedRouting.activeProfile ?? Object.keys(nextProfiles)[0] ?? null);
    setCategories({ ...loadedRouting.categories });
    setAgents({ ...loadedRouting.agents });
    setDirty(false);
  }

  const routing = syncedRouting;
  const loading = routingResult.waiting || AsyncResult.isInitial(routingResult);
  const refreshing = loading && reloadState.forceRefresh;
  const error = asyncResultError(routingResult, gt("Could not load model routing."));

  const triggerReload = (forceRefresh: boolean) => {
    setReloadState((prev) => ({ tick: prev.tick + 1, forceRefresh }));
  };

  const modelList = (routing?.models ?? []).map((m) =>
    m.id.includes("/") ? m.id : `${m.provider}/${m.id}`,
  );
  const modelOptions = Array.from(new Set(modelList)).sort((a, b) => a.localeCompare(b));

  const saveRouting = async () => {
    setSaving(true);
    try {
      await fridayApi.saveModelRouting({
        defaultModel,
        thinkingLevel,
        favorites,
        profiles,
        activeProfile: activeProfile && profiles[activeProfile] ? activeProfile : null,
        categories,
        agents,
      });
      setDirty(false);
      toastManager.add({ type: "success", title: gt("Model routing saved.") });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not save model routing"),
        description: errorMessage(err, gt("Save failed.")),
      });
    }
    setSaving(false);
  };

  if (loading && !routing) {
    return (
      <SettingsSection
        title={gt("Model Pad")}
        icon={<SlidersHorizontalIcon className="size-4 text-muted-foreground" aria-hidden />}
      >
        <FridayLoadingRow label={gt("Loading model catalog and routing...")} />
      </SettingsSection>
    );
  }

  if (error && !routing) {
    return (
      <SettingsSection
        title={gt("Model Pad")}
        icon={<SlidersHorizontalIcon className="size-4 text-muted-foreground" aria-hidden />}
      >
        <FridayErrorRow message={error} onRetry={() => triggerReload(false)} />
      </SettingsSection>
    );
  }

  return (
    <>
      <SettingsSection
        title={gt("Model Pad")}
        icon={<SlidersHorizontalIcon className="size-4 text-muted-foreground" aria-hidden />}
        headerAction={
          <div className="flex items-center gap-2">
            <Badge variant="outline" size="sm">
              <T>
                <Var>{modelOptions.length}</Var> models
              </T>
            </Badge>
            <Button
              size="xs"
              variant="outline"
              disabled={refreshing}
              onClick={() => triggerReload(true)}
            >
              {refreshing ? (
                <Spinner size="xs" />
              ) : (
                <RefreshCwIcon className="size-3" aria-hidden />
              )}
              <T>Refresh catalog</T>
            </Button>
            <Button
              size="xs"
              variant="default"
              disabled={saving || !dirty}
              onClick={() => void saveRouting()}
            >
              {saving ? <Spinner size="xs" /> : <SaveIcon className="size-3" aria-hidden />}
              <T>Save routing</T>
            </Button>
          </div>
        }
      >
        {routing?.modelsError ? (
          <div className="px-3 py-2 text-xs text-warning-foreground sm:px-4">
            {routing.modelsError}
          </div>
        ) : null}

        <ModelDefaultsRows
          defaultModel={defaultModel}
          thinkingLevel={thinkingLevel}
          modelOptions={modelOptions}
          onDefaultModelChange={(next) => {
            setDefaultModel(next);
            setDirty(true);
          }}
          onThinkingLevelChange={(next) => {
            setThinkingLevel(next);
            setDirty(true);
          }}
        />

        <FavoriteModelsRow
          favorites={favorites}
          modelOptions={modelOptions}
          onToggle={(modelId) => {
            setFavorites((prev) =>
              prev.includes(modelId) ? prev.filter((item) => item !== modelId) : [...prev, modelId],
            );
            setDirty(true);
          }}
        />

        <ModelProfilesRow
          profiles={profiles}
          activeProfile={activeProfile}
          modelOptions={modelOptions}
          onSelectProfile={(name) => {
            setActiveProfile(name);
            setDirty(true);
          }}
          onCreateProfile={(name) => {
            if (!profiles[name]) {
              setProfiles((prev) => ({ ...prev, [name]: { models: [] } }));
              setDirty(true);
            }
            setActiveProfile(name);
          }}
          onDeleteProfile={(name) => {
            setProfiles((prev) => {
              const next = { ...prev };
              delete next[name];
              setActiveProfile(Object.keys(next)[0] ?? null);
              return next;
            });
            setDirty(true);
          }}
          onUpdateChain={(profileName, nextChain) => {
            setProfiles((prev) => ({
              ...prev,
              [profileName]: { ...prev[profileName], models: nextChain },
            }));
            setDirty(true);
          }}
        />
      </SettingsSection>

      <CategoryRoutingSection
        modelOptions={modelOptions}
        categories={categories}
        agents={agents}
        onCategoryChange={(category, model) => {
          setCategories((prev) => ({
            ...prev,
            [category]: writeAssignedModel(prev[category], model),
          }));
          setDirty(true);
        }}
        onAgentChange={(agent, model) => {
          setAgents((prev) => ({ ...prev, [agent]: writeAssignedModel(prev[agent], model) }));
          setDirty(true);
        }}
        onAgentRemove={(agent) => {
          setAgents((prev) => {
            const next = { ...prev };
            delete next[agent];
            return next;
          });
          setDirty(true);
        }}
      />
    </>
  );
}
