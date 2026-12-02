import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { KeyRoundIcon, RefreshCwIcon, UserCheckIcon } from "lucide-react";
import { useState } from "react";

import { fridayApi } from "../../../lib/fridayApi";
import { Button } from "../../ui/button";
import { SettingsPageContainer, SettingsSection } from "../settingsLayout";
import { ByokApiKeysSection } from "./ByokApiKeysSection";
import { ByokOAuthSection } from "./ByokOAuthSection";
import { CustomServersSection } from "./CustomServersSection";
import { EngineStatusSection } from "./EngineStatusSection";
import { asyncResultError, FridayErrorRow, FridayLoadingRow, useFridayRead } from "./fridayShared";
import { ModelPadSection } from "./ModelPadSection";

export function ModelsRoutingPanel() {
  const gt = useGT();
  const [authResult, refreshAuth] = useFridayRead("auth-providers", async () => {
    const [providers, customServers] = await Promise.all([
      fridayApi.listAuthProviders(),
      fridayApi.listCustomServers(),
    ]);
    return { providers, customServers };
  });
  const [catalogTick, setCatalogTick] = useState(0);

  const authData = AsyncResult.isSuccess(authResult) ? authResult.value : null;
  const providers = authData?.providers ?? null;
  const customServers = authData?.customServers ?? [];
  const loadingAuth = authResult.waiting || AsyncResult.isInitial(authResult);
  const authError = asyncResultError(authResult, gt("Could not load BYOK providers."));

  const handleAuthChanged = () => {
    refreshAuth();
    setCatalogTick((prev) => prev + 1);
  };

  const customIds = new Set(customServers.map((s) => s.id));
  const oauthProviders = (providers ?? []).filter((p) => p.authType === "oauth");
  const apiKeyProviders = (providers ?? []).filter(
    (p) => p.authType !== "oauth" && !customIds.has(p.id),
  );

  return (
    <SettingsPageContainer>
      <SettingsSection
        title={gt("Subscriptions (OAuth)")}
        icon={<UserCheckIcon className="size-4 text-muted-foreground" aria-hidden />}
        headerAction={
          <Button size="xs" variant="ghost" onClick={refreshAuth}>
            <RefreshCwIcon className="size-3" aria-hidden />
            <T>Refresh</T>
          </Button>
        }
      >
        {loadingAuth && !providers ? (
          <FridayLoadingRow label={gt("Loading subscription providers...")} />
        ) : authError && !providers ? (
          <FridayErrorRow message={authError} onRetry={refreshAuth} />
        ) : (
          <ByokOAuthSection providers={oauthProviders} onChanged={handleAuthChanged} />
        )}
      </SettingsSection>

      <SettingsSection
        title={gt("API Keys")}
        icon={<KeyRoundIcon className="size-4 text-muted-foreground" aria-hidden />}
      >
        {loadingAuth && !providers ? (
          <FridayLoadingRow label={gt("Loading API key providers...")} />
        ) : authError && !providers ? (
          <FridayErrorRow message={authError} onRetry={refreshAuth} />
        ) : (
          <ByokApiKeysSection providers={apiKeyProviders} onChanged={handleAuthChanged} />
        )}
      </SettingsSection>

      <CustomServersSection servers={customServers} onChanged={handleAuthChanged} />

      <ModelPadSection refreshKey={catalogTick} />

      <EngineStatusSection onSynced={() => setCatalogTick((prev) => prev + 1)} />
    </SettingsPageContainer>
  );
}
