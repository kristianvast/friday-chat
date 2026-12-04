// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { FRIDAY_CLOUD_GATEWAY_URL } from "@t3tools/shared/fridayRelay";
import { atomicWrite, FridayError, isObject } from "./fridayFiles.ts";

const DEFAULT_FIREBASE_API_KEY = "AIzaSyBOFFWj9kmKo8rGsPKNRG9eu3t_eOhTa54";
const TOKEN_SKEW_MS = 60_000;

interface SavedAccount {
  readonly refreshToken: string;
  readonly email: string | null;
}

interface TokenReply {
  readonly id_token: string;
  readonly refresh_token: string;
  readonly expires_in: string;
}

export interface FridayCloudAccountInfo {
  readonly signedIn: boolean;
  readonly email: string | null;
  readonly gatewayUrl: string;
}

export interface FridayCloudAccountOptions {
  readonly accountFilePath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchFn?: typeof fetch;
}

function defaultFridayAccountPath(env: NodeJS.ProcessEnv): string {
  const home = env["FRIDAY_HOME"]?.trim();
  if (home) return NodePath.join(home, "account.json");
  return NodePath.join(
    NodeOS.homedir(),
    "Library",
    "Application Support",
    "Friday",
    "account.json",
  );
}

function readSavedAccount(filePath: string): SavedAccount | null {
  try {
    const parsed = JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as unknown;
    if (!isObject(parsed) || typeof parsed["refreshToken"] !== "string") return null;
    const refreshToken = parsed["refreshToken"].trim();
    if (!refreshToken) return null;
    const email = typeof parsed["email"] === "string" ? parsed["email"].trim() : "";
    return { refreshToken, email: email || null };
  } catch {
    return null;
  }
}

export function createFridayCloudAccount(options: FridayCloudAccountOptions = {}) {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? fetch;
  const accountFilePath = options.accountFilePath ?? defaultFridayAccountPath(env);
  let cached: {
    readonly refreshToken: string;
    readonly token: string;
    readonly expiresAt: number;
  } | null = null;
  let inflight: Promise<string> | null = null;

  const gatewayUrl = () => env["FRIDAY_GATEWAY_URL"]?.trim() || FRIDAY_CLOUD_GATEWAY_URL;
  const firebaseApiKey = () => env["FRIDAY_FIREBASE_API_KEY"]?.trim() || DEFAULT_FIREBASE_API_KEY;

  function readInfo(): FridayCloudAccountInfo {
    const overrideToken = env["FRIDAY_CLOUD_ID_TOKEN"]?.trim();
    if (overrideToken) {
      return {
        signedIn: true,
        email: env["FRIDAY_CLOUD_EMAIL"]?.trim() || null,
        gatewayUrl: gatewayUrl(),
      };
    }
    const saved = readSavedAccount(accountFilePath);
    return {
      signedIn: saved !== null,
      email: saved?.email ?? null,
      gatewayUrl: gatewayUrl(),
    };
  }

  async function exchange(saved: SavedAccount): Promise<string> {
    const key = firebaseApiKey();
    const url = `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(key)}`;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: saved.refreshToken,
    }).toString();
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!response.ok) {
      throw new FridayError({
        status: 403,
        detail: "Friday Cloud session expired. Sign in again in the Friday app.",
      });
    }
    const reply = (await response.json()) as Partial<TokenReply>;
    if (typeof reply.id_token !== "string" || !reply.id_token) {
      throw new FridayError({ status: 500, detail: "Firebase returned an invalid token reply." });
    }
    const nextRefresh =
      typeof reply.refresh_token === "string" && reply.refresh_token
        ? reply.refresh_token
        : saved.refreshToken;
    if (nextRefresh !== saved.refreshToken) {
      try {
        await atomicWrite(
          accountFilePath,
          JSON.stringify({ refreshToken: nextRefresh, email: saved.email }),
        );
      } catch {}
    }
    const expiresSec = Number(reply.expires_in ?? 0);
    cached = {
      refreshToken: nextRefresh,
      token: reply.id_token,
      expiresAt: Date.now() + (Number.isFinite(expiresSec) ? expiresSec * 1000 : 0),
    };
    return reply.id_token;
  }

  async function getIdToken(): Promise<string> {
    const overrideToken = env["FRIDAY_CLOUD_ID_TOKEN"]?.trim();
    if (overrideToken) return overrideToken;
    const saved = readSavedAccount(accountFilePath);
    if (!saved) {
      cached = null;
      throw new FridayError({
        status: 403,
        detail: "Sign in to Friday Cloud in the Friday app first.",
      });
    }
    if (
      cached &&
      cached.refreshToken === saved.refreshToken &&
      cached.expiresAt > Date.now() + TOKEN_SKEW_MS
    ) {
      return cached.token;
    }
    if (inflight) return inflight;
    inflight = exchange(saved).finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return { readInfo, getIdToken, gatewayUrl };
}

export type FridayCloudAccount = ReturnType<typeof createFridayCloudAccount>;
