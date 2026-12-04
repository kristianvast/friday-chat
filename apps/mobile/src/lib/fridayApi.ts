import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  createFridayModelsClient,
  createFridayToolsClient,
  type FridayAgent,
  type FridayRequestFn,
} from "@t3tools/shared/fridayApi";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";

import { environmentSession } from "../state/session";

export class MobileFridayApiError extends Schema.TaggedError<MobileFridayApiError>()(
  "MobileFridayApiError",
  {
    status: Schema.Number,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

function buildFridayUrl(baseUrl: string, path: string, query?: Record<string, string>): string {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const url = new URL(`${normalizedBase}/api/friday${path}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

export function createMobileFridayRequest(prepared: PreparedConnection): FridayRequestFn {
  return async <T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    options?: {
      readonly query?: Record<string, string>;
      readonly body?: unknown;
    },
  ): Promise<T> => {
    const url = buildFridayUrl(prepared.httpBaseUrl, path, options?.query);
    const headers: Record<string, string> = {};
    const auth = prepared.httpAuthorization;
    if (auth?._tag === "Bearer") {
      headers["Authorization"] = `Bearer ${auth.token}`;
    } else if (auth?._tag === "Dpop") {
      headers["Authorization"] = `DPoP ${auth.accessToken}`;
    }
    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(url, {
      method,
      headers,
      ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { error: text };
      }
    }
    if (!response.ok) {
      const message =
        parsed &&
        typeof parsed === "object" &&
        "error" in parsed &&
        typeof parsed.error === "string"
          ? parsed.error
          : `Request failed (${response.status})`;
      throw new MobileFridayApiError({ status: response.status, detail: message });
    }
    return parsed as T;
  };
}

export function createMobileFridayClient(prepared: PreparedConnection) {
  const request = createMobileFridayRequest(prepared);
  return {
    models: createFridayModelsClient(request),
    tools: (agent: FridayAgent) => createFridayToolsClient(request, agent),
  };
}

type MobileFridayClient = ReturnType<typeof createMobileFridayClient>;

const isMobileFridayApiError = Schema.is(MobileFridayApiError);

const fridayAtom =
  <A>(read: (client: MobileFridayClient) => Promise<A>) =>
  (id: EnvironmentId | null) =>
    Atom.make((get) => {
      const prepared =
        id === null
          ? null
          : Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
      return prepared
        ? Effect.tryPromise({
            try: () => read(createMobileFridayClient(prepared)),
            catch: (cause) =>
              isMobileFridayApiError(cause)
                ? cause
                : new MobileFridayApiError({ status: 0, detail: String(cause) }),
          })
        : Effect.succeed(null);
    });

export const fridayModelRoutingAtom = Atom.family(
  fridayAtom((client) => client.models.getModelRouting(false)),
);

export const fridayModelSettingsAtom = Atom.family(
  fridayAtom(async (client) => {
    const [routing, authProviders, modelsJson, codexBar] = await Promise.all([
      client.models.getModelRouting(false),
      client.models.listAuthProviders().catch(() => []),
      client.models.listModelsJsonProviders().catch(() => null),
      client.models.getCodexBarOverview(false).catch(() => null),
    ]);
    return { routing, authProviders, modelsJson, codexBar };
  }),
);

export const fridayToolsOverviewAtom = {
  complex: Atom.family(fridayAtom((client) => client.tools("complex").getToolsOverview())),
  casual: Atom.family(fridayAtom((client) => client.tools("casual").getToolsOverview())),
} satisfies Record<FridayAgent, unknown>;

export function fridayLoadFailure(
  result: AsyncResult.AsyncResult<unknown, MobileFridayApiError>,
  fallback: string,
): string | null {
  if (!AsyncResult.isFailure(result)) return null;
  const error = Cause.squash(result.cause);
  return error instanceof Error ? error.message : fallback;
}
