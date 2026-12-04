import {
  AuthEnvironmentMaintainScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { z } from "zod";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { FridayCloudRelay, type FridayCloudRelayService } from "./fridayCloudRelay.ts";
import { providerId } from "./fridayAuthProbe.ts";
import {
  apiKeyInput,
  createFridayAuthService,
  customServerInput,
  verifyKeyInput,
} from "./fridayAuthService.ts";
import { createFridayCodexBarService } from "./fridayCodexBarService.ts";
import {
  createFridayComputerUseService,
  safetyGatesPatch,
  sessionControl,
} from "./fridayComputerUseService.ts";
import { FridayError, isFridayError } from "./fridayFiles.ts";
import { createFridayMemoryService } from "./fridayMemoryService.ts";
import { createFridayModelsService, modelRoutingPatch } from "./fridayModelsService.ts";
import { createFridayPaths } from "./fridayPaths.ts";
import {
  addonToggleInput,
  createFridayToolsService,
  mcpShare,
  mcpTarget,
  mcpToggle,
  mcpUpsert,
  piPackageInstallInput,
  piPackageRemoveInput,
  piPackageSearchQuery,
  skillToggleInput,
} from "./fridayToolsService.ts";

const str = z.string().min(1).max(8192);
const storeId = z.string().min(1).max(256);
const store = z.strictObject({ storeId });
const memPath = store.extend({ path: str });
const routeId = z.object({ id: providerId });
const headers = { "cache-control": "no-store" };
const maxBody = 7 * 1024 * 1024;
const providersScope = AuthProvidersManageScope;
const settingsScope = AuthSettingsWriteScope;
const hostScope = AuthEnvironmentMaintainScope;

function decode<A>(schema: z.ZodType<A>, input: unknown): A {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new FridayError({ status: 400, detail: "Invalid Friday request." });
  return parsed.data;
}

function json(body: unknown, status = 200) {
  return HttpServerResponse.json(body, { status, headers });
}

type FridayAuth = Pick<EnvironmentAuth.EnvironmentAuth["Service"], "authenticateHttpRequest">;

const requestInput = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const params = yield* HttpRouter.params;
  const url = new URL(request.url, "http://localhost");
  return {
    params,
    query: Object.fromEntries(url.searchParams),
    request,
  };
});

type RouteInput = Effect.Success<typeof requestInput>;

async function readBody(request: RouteInput["request"]): Promise<unknown> {
  if (
    request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
  ) {
    throw new FridayError({ status: 400, detail: "Content-Type must be application/json." });
  }
  const webRequest = HttpServerRequest.toWebResult(request);
  if (webRequest._tag === "Failure")
    throw new FridayError({ status: 400, detail: "Could not read the request body." });
  const stream = webRequest.success.body;
  if (!stream) throw new FridayError({ status: 400, detail: "JSON request body is required." });
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBody)
        throw new FridayError({ status: 400, detail: "Request body is too large." });
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new FridayError({ status: 400, detail: "Invalid JSON request." });
    throw error;
  } finally {
    await reader.cancel();
  }
}

export function makeFridayRoutes(
  paths = createFridayPaths(),
  options: { readonly allowWithoutAuth?: boolean } = {},
) {
  return Layer.unwrap(
    Effect.gen(function* () {
      const service = yield* Effect.serviceOption(EnvironmentAuth.EnvironmentAuth);
      const cloudRelay = yield* Effect.serviceOption(FridayCloudRelay);
      const auth = yield* Effect.acquireRelease(
        Effect.sync(() => createFridayAuthService(paths)),
        (auth) => Effect.sync(auth.dispose),
      );
      return buildFridayRoutes(
        paths,
        auth,
        options.allowWithoutAuth === true,
        service._tag === "Some" ? service.value : undefined,
        cloudRelay._tag === "Some" ? cloudRelay.value : undefined,
      );
    }),
  );
}

function buildFridayRoutes(
  paths: ReturnType<typeof createFridayPaths>,
  auth: ReturnType<typeof createFridayAuthService>,
  allowWithoutAuth: boolean,
  authService?: FridayAuth,
  cloudRelay?: FridayCloudRelayService,
) {
  const models = createFridayModelsService(paths);
  const tools = createFridayToolsService(paths);
  const casualTools = createFridayToolsService(
    createFridayPaths({
      homeDir: paths.homeDir,
      repoRoot: paths.repoRoot,
      env: paths.env,
      agent: "casual",
    }),
  );
  const memory = createFridayMemoryService(paths);
  const computer = createFridayComputerUseService();
  const codexBar = createFridayCodexBarService(paths);

  function route(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: `/${string}`,
    scope: AuthEnvironmentScope,
    handle: (input: RouteInput) => unknown | Promise<unknown>,
  ) {
    return HttpRouter.add(
      method,
      `/api/friday${path}`,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (authService) {
          const authenticated = yield* authService
            .authenticateHttpRequest(request)
            .pipe(Effect.result);
          if (authenticated._tag === "Failure") {
            if (EnvironmentAuth.isServerAuthCredentialError(authenticated.failure)) {
              return yield* json({ error: "Authentication required." }, 401);
            }
            yield* Effect.logError("Friday HTTP authentication failed");
            return yield* json({ error: "Internal server error." }, 500);
          }
          if (!authenticated.success.scopes.includes(scope)) {
            return yield* json({ error: "Required permission is missing." }, 403);
          }
        } else if (!allowWithoutAuth) {
          return yield* json({ error: "Authentication is unavailable." }, 401);
        }

        const input = yield* requestInput;
        const result = yield* Effect.tryPromise({
          try: async () => handle(input),
          catch: (error) =>
            isFridayError(error)
              ? error
              : new FridayError({ status: 500, detail: "Internal server error." }),
        }).pipe(Effect.result);
        if (result._tag === "Success") return yield* json(result.success);
        if (result.failure.status === 500)
          yield* Effect.logError(`Friday HTTP handler failed: ${method} ${path}`);
        return yield* json({ error: result.failure.message }, result.failure.status);
      }),
    );
  }
  const body =
    <A>(schema: z.ZodType<A>, handler: (input: A) => unknown | Promise<unknown>) =>
    async (input: RouteInput) =>
      handler(decode(schema, await readBody(input.request)));
  const query =
    <A>(schema: z.ZodType<A>, handler: (input: A) => unknown | Promise<unknown>) =>
    (input: RouteInput) =>
      handler(decode(schema, input.query));
  const id = (handler: (id: string) => unknown | Promise<unknown>) => (input: RouteInput) =>
    handler(decode(routeId, input.params).id);

  const agentToolRoutes = (prefix: "" | "/casual", agentTools: typeof tools) =>
    Layer.mergeAll(
      route(
        "GET",
        `${prefix}/tools/overview`,
        hostScope,
        query(z.strictObject({ projectCwd: str.optional() }), ({ projectCwd }) =>
          agentTools.getToolsOverview(projectCwd),
        ),
      ),
      route("POST", `${prefix}/tools/mcp`, hostScope, body(mcpUpsert, agentTools.upsertMcpServer)),
      route(
        "PUT",
        `${prefix}/tools/mcp/toggle`,
        hostScope,
        body(mcpToggle, agentTools.toggleMcpServer),
      ),
      route(
        "PUT",
        `${prefix}/tools/mcp/share`,
        hostScope,
        body(mcpShare, agentTools.shareMcpServer),
      ),
      route(
        "DELETE",
        `${prefix}/tools/mcp`,
        hostScope,
        body(mcpTarget, agentTools.deleteMcpServer),
      ),
      route(
        "PUT",
        `${prefix}/tools/addons`,
        hostScope,
        body(addonToggleInput, agentTools.toggleAddon),
      ),
      route(
        "PUT",
        `${prefix}/tools/skills`,
        hostScope,
        body(skillToggleInput, agentTools.toggleSkill),
      ),
      route(
        "GET",
        `${prefix}/tools/packages/search`,
        hostScope,
        query(piPackageSearchQuery, ({ query }) => agentTools.searchPiPackages(query)),
      ),
      route(
        "POST",
        `${prefix}/tools/packages/install`,
        hostScope,
        body(piPackageInstallInput, agentTools.installPiPackage),
      ),
      route(
        "DELETE",
        `${prefix}/tools/packages`,
        hostScope,
        body(piPackageRemoveInput, agentTools.removePiPackage),
      ),
    );

  return Layer.mergeAll(
    route("GET", "/auth/providers", providersScope, auth.listAuthProviders),
    route(
      "POST",
      "/auth/api-key",
      providersScope,
      body(apiKeyInput, ({ providerId, apiKey, baseUrl }) =>
        auth.saveApiKey(providerId, apiKey, baseUrl),
      ),
    ),
    route(
      "POST",
      "/auth/verify",
      providersScope,
      body(verifyKeyInput, ({ providerId, apiKey, baseUrl }) =>
        auth.verifyApiKey(providerId, apiKey, baseUrl),
      ),
    ),
    route("DELETE", "/auth/provider/:id", providersScope, id(auth.removeProviderAuth)),
    route(
      "POST",
      "/auth/oauth/start",
      providersScope,
      body(z.strictObject({ providerId }), ({ providerId }) => auth.startOAuthLogin(providerId)),
    ),
    route("GET", "/auth/oauth/:id", providersScope, id(auth.getOAuthSession)),
    route("DELETE", "/auth/oauth/:id", providersScope, id(auth.cancelOAuthSession)),
    route("GET", "/auth/custom-servers", providersScope, auth.listCustomServers),
    route("GET", "/auth/models-json", providersScope, auth.listModelsJsonProviders),
    route(
      "POST",
      "/auth/custom-servers",
      providersScope,
      body(customServerInput, auth.upsertCustomServer),
    ),
    route("DELETE", "/auth/custom-servers/:id", providersScope, id(auth.removeCustomServer)),
    route("POST", "/auth/custom-servers/:id/test", providersScope, id(auth.testCustomServer)),
    route(
      "GET",
      "/usage/codexbar",
      settingsScope,
      query(
        z.strictObject({ forceRefresh: z.enum(["true", "false"]).optional() }),
        ({ forceRefresh }) => codexBar.getCodexBarOverview(forceRefresh === "true"),
      ),
    ),
    route("POST", "/usage/codexbar/open", settingsScope, codexBar.openCodexBar),
    route(
      "GET",
      "/models/routing",
      settingsScope,
      query(
        z.strictObject({ forceRefresh: z.enum(["true", "false"]).optional() }),
        ({ forceRefresh }) => models.getModelRouting(forceRefresh === "true"),
      ),
    ),
    route(
      "PUT",
      "/models/routing",
      settingsScope,
      body(modelRoutingPatch, models.saveModelRouting),
    ),
    agentToolRoutes("", tools),
    agentToolRoutes("/casual", casualTools),
    route("GET", "/engine/status", hostScope, tools.getEngineStatus),
    route(
      "POST",
      "/engine/sync",
      hostScope,
      body(z.strictObject({ updateUpstream: z.boolean() }), ({ updateUpstream }) =>
        tools.runEngineSync(updateUpstream),
      ),
    ),
    route("GET", "/memory/stores", hostScope, memory.listMemoryStores),
    route(
      "GET",
      "/memory/tree",
      hostScope,
      query(store, ({ storeId }) => memory.listMemoryTree(storeId)),
    ),
    route(
      "GET",
      "/memory/file",
      hostScope,
      query(memPath, ({ storeId, path }) => memory.readMemoryFile(storeId, path)),
    ),
    route(
      "PUT",
      "/memory/file",
      hostScope,
      body(memPath.extend({ content: z.string().max(1024 * 1024) }), ({ storeId, path, content }) =>
        memory.writeMemoryFile(storeId, path, content),
      ),
    ),
    route(
      "GET",
      "/memory/search",
      hostScope,
      query(store.extend({ query: z.string().trim().min(1).max(512) }), ({ storeId, query }) =>
        memory.searchMemory(storeId, query),
      ),
    ),
    route(
      "GET",
      "/memory/history",
      hostScope,
      query(store, ({ storeId }) => memory.getMemoryGitLog(storeId)),
    ),
    route("GET", "/computer-use/status", hostScope, computer.getComputerUseStatus),
    route(
      "PUT",
      "/computer-use/gates",
      hostScope,
      body(safetyGatesPatch, computer.updateSafetyGates),
    ),
    route(
      "POST",
      "/computer-use/session",
      hostScope,
      body(sessionControl, computer.controlSession),
    ),
    ...(cloudRelay
      ? [
          route("GET", "/cloud-relay/status", hostScope, () => cloudRelay.getStatus()),
          route(
            "PUT",
            "/cloud-relay",
            hostScope,
            body(z.strictObject({ enabled: z.boolean() }), ({ enabled }) =>
              cloudRelay.setEnabled(enabled),
            ),
          ),
          route("POST", "/cloud-relay/pair", hostScope, () =>
            Effect.runPromise(cloudRelay.createPairing()),
          ),
          route("POST", "/cloud-relay/rotate", hostScope, () => cloudRelay.rotateKey()),
        ]
      : []),
  );
}

export const layerFridayRoutes = makeFridayRoutes();
