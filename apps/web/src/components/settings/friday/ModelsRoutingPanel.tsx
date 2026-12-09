import { defaultInstanceIdForDriver, ProviderDriverKind } from "@t3tools/contracts";
import { resetLaneModels } from "@t3tools/shared/fridayModelLanes";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";

import {
  fridayApi,
  type FridayModelPad,
  type FridayModelRouting,
  type FridayThinkingLevel,
} from "../../../lib/fridayApi";
import {
  useEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "../../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { toastManager } from "../../ui/toast";
import { SettingsPageContainer, SettingsSection } from "../settingsLayout";
import { CategoryRoutingSection, writeAssignedModel } from "./CategoryRoutingSection";
import { CodexBarUsageSection } from "./CodexBarUsageSection";
import {
  asyncResultError,
  errorMessage,
  FridayErrorRow,
  FridayLoadingRow,
  useFridayRead,
} from "./fridayShared";
import { modelSlug, writeLaneProfile, type BuiltinLaneId } from "./modelRouting.logic";
import { ModelRoutingSection } from "./ModelRoutingSection";
import { ModelsJsonProvidersSection } from "./ModelsJsonProvidersSection";
import { ProviderBrowserSection } from "./ProviderBrowserSection";

const COMPLEX_INSTANCE_ID = defaultInstanceIdForDriver(ProviderDriverKind.make("omo"));

export function ModelsRoutingPanel() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const { favorites: favoriteEntries } = useEnvironmentModelPreferences(environmentId);
  const toggleFavorite = useToggleEnvironmentModelFavorite(environmentId);
  const [authResult, refreshAuth] = useFridayRead("auth-providers-v2", async () => {
    const [providers, customServers, modelsJson] = await Promise.all([
      fridayApi.listAuthProviders(),
      fridayApi.listCustomServers(),
      fridayApi.listModelsJsonProviders(),
    ]);
    return { providers, customServers, modelsJson };
  });

  const [routingReload, setRoutingReload] = useState({ tick: 0, forceRefresh: false });
  const [routingResult, refreshRouting] = useFridayRead(
    `routing:${routingReload.tick}:${routingReload.forceRefresh}`,
    () => fridayApi.getModelRouting(routingReload.forceRefresh),
  );

  const [codexBarTick, setCodexBarTick] = useState(0);
  const [codexBarResult] = useFridayRead(`codexbar:${codexBarTick}`, () =>
    fridayApi.getCodexBarOverview(codexBarTick > 0),
  );

  const [savingRouting, setSavingRouting] = useState(false);

  const routing = AsyncResult.isSuccess(routingResult) ? routingResult.value : null;
  const loadingRouting = routingResult.waiting || AsyncResult.isInitial(routingResult);
  const refreshingCatalog = loadingRouting && routingReload.forceRefresh;
  const routingError = asyncResultError(routingResult, gt("Could not load model routing."));

  const authData = AsyncResult.isSuccess(authResult) ? authResult.value : null;
  const loadingAuth = authResult.waiting || AsyncResult.isInitial(authResult);
  const authError = asyncResultError(authResult, gt("Could not load BYOK providers."));

  const codexBarOverview = AsyncResult.isSuccess(codexBarResult) ? codexBarResult.value : null;
  const loadingCodexBar = codexBarResult.waiting || AsyncResult.isInitial(codexBarResult);
  const refreshingCodexBar = loadingCodexBar && codexBarTick > 0;
  const codexBarError = asyncResultError(codexBarResult, gt("Could not load CodexBar usage."));

  const reloadRouting = (forceRefresh: boolean) => {
    setRoutingReload((prev) => ({ tick: prev.tick + 1, forceRefresh }));
  };

  const handleAuthChanged = () => {
    refreshAuth();
    reloadRouting(true);
  };

  const patchRouting = async (
    patch: Partial<Omit<FridayModelRouting, "models" | "modelsError" | "resolvedProfiles">>,
    successTitle: string,
  ) => {
    setSavingRouting(true);
    try {
      await fridayApi.saveModelRouting(patch);
      toastManager.add({ type: "success", title: successTitle });
      refreshRouting();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not save model routing"),
        description: errorMessage(err, gt("Save failed.")),
      });
    }
    setSavingRouting(false);
  };

  const modelOptions = Array.from(new Set((routing?.models ?? []).map(modelSlug))).sort((a, b) =>
    a.localeCompare(b),
  );
  const favorites = favoriteEntries
    .filter((entry) => entry.provider === COMPLEX_INSTANCE_ID)
    .map((entry) => entry.model);

  return (
    <SettingsPageContainer>
      {loadingRouting && !routing ? (
        <SettingsSection
          title={gt("Model routing")}
          icon={<SlidersHorizontalIcon className="size-4 text-muted-foreground" aria-hidden />}
        >
          <FridayLoadingRow label={gt("Loading model catalog and routing...")} />
        </SettingsSection>
      ) : routingError && !routing ? (
        <SettingsSection
          title={gt("Model routing")}
          icon={<SlidersHorizontalIcon className="size-4 text-muted-foreground" aria-hidden />}
        >
          <FridayErrorRow message={routingError} onRetry={() => reloadRouting(false)} />
        </SettingsSection>
      ) : routing ? (
        <>
          <ModelRoutingSection
            routing={routing}
            refreshing={refreshingCatalog}
            saving={savingRouting}
            onRefreshCatalog={() => reloadRouting(true)}
            onSelectLane={(laneId: BuiltinLaneId) =>
              void patchRouting({ activeProfile: laneId }, gt("Active lane saved."))
            }
            onSaveLane={(
              laneId: BuiltinLaneId,
              update: {
                readonly model: string;
                readonly effort: FridayThinkingLevel;
                readonly displayName: string | null;
                readonly preserveModels: boolean;
              },
            ) => {
              const profiles = writeLaneProfile(
                routing.profiles,
                laneId,
                update.model,
                update.effort,
                {
                  displayName: update.displayName,
                  preserveModels: update.preserveModels,
                },
              );
              void patchRouting({ profiles }, gt("Lane profile saved."));
            }}
            onResetLanes={() =>
              void patchRouting(
                { profiles: resetLaneModels(routing.profiles) },
                gt("Lanes are back on Friday's defaults."),
              )
            }
            onSavePadLabels={(modelPad: FridayModelPad | null) =>
              void patchRouting({ modelPad }, gt("Pad labels saved."))
            }
            onSaveStartup={(next) =>
              void patchRouting(
                { defaultModel: next.defaultModel, thinkingLevel: next.thinkingLevel },
                gt("Startup model saved."),
              )
            }
          />

          <CategoryRoutingSection
            modelOptions={modelOptions}
            categories={routing.categories ?? {}}
            agents={routing.agents ?? {}}
            disabled={savingRouting}
            onCategoryChange={(category, model) => {
              const nextCategories = {
                ...routing.categories,
                [category]: writeAssignedModel(routing.categories?.[category], model),
              };
              void patchRouting({ categories: nextCategories }, gt("Specialized routing saved."));
            }}
            onAgentChange={(agent, model) => {
              const nextAgents = {
                ...routing.agents,
                [agent]: writeAssignedModel(routing.agents?.[agent], model),
              };
              void patchRouting({ agents: nextAgents }, gt("Specialized routing saved."));
            }}
            onAgentRemove={(agent) => {
              const nextAgents = { ...routing.agents };
              delete nextAgents[agent];
              void patchRouting({ agents: nextAgents }, gt("Specialized routing saved."));
            }}
          />
        </>
      ) : null}

      <ModelsJsonProvidersSection
        catalog={authData?.modelsJson ?? null}
        onChanged={handleAuthChanged}
      />

      {loadingAuth && !authData ? (
        <SettingsSection title={gt("Provider connections & models")}>
          <FridayLoadingRow label={gt("Loading providers...")} />
        </SettingsSection>
      ) : authError && !authData ? (
        <SettingsSection title={gt("Provider connections & models")}>
          <FridayErrorRow message={authError} onRetry={refreshAuth} />
        </SettingsSection>
      ) : authData ? (
        <ProviderBrowserSection
          providers={authData.providers}
          customServers={authData.customServers}
          models={routing?.models ?? []}
          favorites={favorites}
          codexBarUsage={codexBarOverview?.usage ?? []}
          savingFavorites={false}
          onToggleFavorite={(slug) => void toggleFavorite(COMPLEX_INSTANCE_ID, slug)}
          onAuthChanged={handleAuthChanged}
          onRefresh={refreshAuth}
        />
      ) : null}

      <CodexBarUsageSection
        overview={codexBarOverview}
        loading={loadingCodexBar}
        refreshing={refreshingCodexBar}
        error={codexBarError}
        onRefresh={() => setCodexBarTick((tick) => tick + 1)}
      />
    </SettingsPageContainer>
  );
}
