import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { useSyncExternalStore } from "react";

import {
  getFridayLaunchArg,
  mirrorFridayDebugOverrides,
  setFridaySharedRefreshToken,
  writeFridayAppGroupValue,
} from "../../native/fridayNative";
import { setFridayCloudTokenProvider } from "./fridayCloudAuth";

export const DEFAULT_FRIDAY_GATEWAY_URL = "https://gateway.friday.vastveit.dev";
export const DEFAULT_FRIDAY_CONTEXT_URL = "https://context.friday.vastveit.dev";
export const FRIDAY_FIREBASE_API_KEY = "AIzaSyBOFFWj9kmKo8rGsPKNRG9eu3t_eOhTa54";

const REFRESH_TOKEN_KEY = "friday.cloud.refreshToken";
const EMAIL_KEY = "friday.cloud.email";

export interface FridayCloudAccountSnapshot {
  readonly hydrated: boolean;
  readonly signedIn: boolean;
  readonly signingIn: boolean;
  readonly email: string | null;
  readonly waitlisted: boolean;
  readonly failure: string | null;
  readonly gatewayURL: string;
  readonly contextURL: string;
  readonly usingDebugToken: boolean;
}

interface TokenExchangeReply {
  readonly id_token: string;
  readonly refresh_token: string;
  readonly expires_in: string;
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function readEnv(key: string): string | null {
  if (typeof process === "undefined") return null;
  const val = process.env[key]?.trim();
  return val && val.length > 0 ? val : null;
}

function resolveScheme(): string {
  const raw = Constants.expoConfig?.scheme;
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === "string" && raw[0].trim().length > 0) {
    return raw[0].trim();
  }
  return "friday";
}

function resolveGatewayURL(): string {
  const fromArg = getFridayLaunchArg("gatewayURL");
  if (fromArg) return trimTrailingSlash(fromArg);
  const fromEnv = readEnv("EXPO_PUBLIC_FRIDAY_GATEWAY_URL");
  if (fromEnv) return trimTrailingSlash(fromEnv);
  return DEFAULT_FRIDAY_GATEWAY_URL;
}

function resolveContextURL(): string {
  const fromArg = getFridayLaunchArg("contextURL");
  if (fromArg) return trimTrailingSlash(fromArg);
  const fromEnv = readEnv("EXPO_PUBLIC_FRIDAY_CONTEXT_URL");
  if (fromEnv) return trimTrailingSlash(fromEnv);
  return DEFAULT_FRIDAY_CONTEXT_URL;
}

function resolveDebugToken(): string | null {
  return getFridayLaunchArg("idToken") ?? readEnv("EXPO_PUBLIC_FRIDAY_CLOUD_ID_TOKEN");
}

function randomHexState(byteCount = 32): string {
  const bytes = Crypto.getRandomBytes(byteCount);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function singleQueryParam(url: URL, name: string): string | null {
  const all = url.searchParams.getAll(name);
  return all.length === 1 ? (all[0] ?? null) : null;
}

class FridayCloudAccountController {
  #snapshot: FridayCloudAccountSnapshot;
  #listeners = new Set<() => void>();
  #refreshToken: string | null = null;
  #pendingState: string | null = null;
  #cachedIdToken: { readonly token: string; readonly expiresAt: number } | null = null;
  #refreshing: Promise<TokenExchangeReply> | null = null;
  #hydratePromise: Promise<void> | null = null;

  constructor() {
    const debugToken = resolveDebugToken();
    const gatewayURL = resolveGatewayURL();
    const contextURL = resolveContextURL();
    this.#snapshot = {
      hydrated: false,
      signedIn: debugToken !== null,
      signingIn: false,
      email: null,
      waitlisted: false,
      failure: null,
      gatewayURL,
      contextURL,
      usingDebugToken: debugToken !== null,
    };
    if (debugToken !== null) {
      this.#syncRelayProvider(true);
    }
  }

  getSnapshot = (): FridayCloudAccountSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  get gatewayURL(): string {
    return this.#snapshot.gatewayURL;
  }

  get contextURL(): string {
    return this.#snapshot.contextURL;
  }

  #emit(patch: Partial<FridayCloudAccountSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }

  #syncRelayProvider(signedIn: boolean): void {
    if (signedIn) {
      setFridayCloudTokenProvider({
        getIdToken: () => this.getIdToken(),
      });
    } else {
      setFridayCloudTokenProvider(null);
    }
  }

  async hydrate(): Promise<void> {
    if (this.#hydratePromise) return this.#hydratePromise;
    this.#hydratePromise = (async () => {
      mirrorFridayDebugOverrides();
      const gatewayURL = resolveGatewayURL();
      const contextURL = resolveContextURL();
      const debugToken = resolveDebugToken();

      writeFridayAppGroupValue("gatewayURL", gatewayURL);
      writeFridayAppGroupValue("contextURL", contextURL);

      let storedToken: string | null = null;
      let storedEmail: string | null = null;
      try {
        storedToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
        storedEmail = await SecureStore.getItemAsync(EMAIL_KEY);
      } catch {}

      this.#refreshToken = storedToken;
      if (storedToken) {
        setFridaySharedRefreshToken(storedToken);
      }
      const signedIn = debugToken !== null || Boolean(storedToken);
      this.#syncRelayProvider(signedIn);
      this.#emit({
        hydrated: true,
        signedIn,
        email: storedEmail ?? (debugToken ? "qa@example.com" : null),
        gatewayURL,
        contextURL,
        usingDebugToken: debugToken !== null,
      });

      if (signedIn) {
        await this.checkAccess();
      }
    })();
    return this.#hydratePromise;
  }

  async signIn(): Promise<boolean> {
    if (this.#snapshot.signingIn) return false;
    const state = randomHexState(32);
    this.#pendingState = state;
    this.#emit({ signingIn: true, failure: null });

    const scheme = resolveScheme();
    const signinUrl = new URL(`${this.#snapshot.gatewayURL}/signin`);
    signinUrl.searchParams.set("state", state);

    try {
      const result = await WebBrowser.openAuthSessionAsync(signinUrl.toString(), `${scheme}://`);
      if (result.type === "success" && result.url) {
        return await this.handleAuthCallbackUrl(result.url);
      }
      this.#pendingState = null;
      this.#emit({ signingIn: false });
      return false;
    } catch (error) {
      this.#pendingState = null;
      this.#emit({
        signingIn: false,
        failure: error instanceof Error ? error.message : "Could not open Friday sign-in.",
      });
      return false;
    }
  }

  async handleAuthCallbackUrl(rawUrl: string): Promise<boolean> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return false;
    }
    if (parsed.hostname !== "auth" && parsed.pathname !== "/auth") {
      return false;
    }
    const state = singleQueryParam(parsed, "state");
    const refreshToken = singleQueryParam(parsed, "refresh_token");
    const email = singleQueryParam(parsed, "email");

    if (!this.#pendingState || state !== this.#pendingState || !refreshToken) {
      this.#emit({
        signingIn: false,
        failure: "That sign-in did not start on this iPhone. Try again.",
      });
      return false;
    }

    this.#pendingState = null;
    this.#refreshToken = refreshToken;
    this.#cachedIdToken = null;
    this.#refreshing = null;

    try {
      await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
      if (email) {
        await SecureStore.setItemAsync(EMAIL_KEY, email);
      } else {
        await SecureStore.deleteItemAsync(EMAIL_KEY);
      }
    } catch {}
    setFridaySharedRefreshToken(refreshToken);

    this.#syncRelayProvider(true);
    this.#emit({
      signedIn: true,
      signingIn: false,
      email: email ?? this.#snapshot.email,
      failure: null,
      usingDebugToken: false,
    });

    await this.checkAccess();
    return true;
  }

  async signOut(): Promise<void> {
    this.#pendingState = null;
    this.#refreshToken = null;
    this.#cachedIdToken = null;
    this.#refreshing = null;
    try {
      await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
      await SecureStore.deleteItemAsync(EMAIL_KEY);
    } catch {}
    setFridaySharedRefreshToken(null);
    this.#syncRelayProvider(false);
    this.#emit({
      signedIn: false,
      signingIn: false,
      email: null,
      waitlisted: false,
      failure: null,
      usingDebugToken: false,
    });
  }

  async getIdToken(): Promise<string> {
    const debugToken = resolveDebugToken();
    if (debugToken) return debugToken;

    if (this.#cachedIdToken && this.#cachedIdToken.expiresAt > Date.now() + 60_000) {
      return this.#cachedIdToken.token;
    }
    if (this.#refreshing) {
      return (await this.#refreshing).id_token;
    }

    if (!this.#refreshToken) {
      try {
        this.#refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
      } catch {}
    }
    const refreshToken = this.#refreshToken;
    if (!refreshToken) {
      throw new Error("Sign in to Friday first");
    }

    const promise = exchangeRefreshToken(refreshToken);
    this.#refreshing = promise;
    try {
      const reply = await promise;
      if (reply.refresh_token && reply.refresh_token !== refreshToken) {
        this.#refreshToken = reply.refresh_token;
        try {
          await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, reply.refresh_token);
        } catch {}
        setFridaySharedRefreshToken(reply.refresh_token);
      }
      const expiresSec = Number(reply.expires_in) || 0;
      this.#cachedIdToken = {
        token: reply.id_token,
        expiresAt: Date.now() + expiresSec * 1000,
      };
      return reply.id_token;
    } finally {
      if (this.#refreshing === promise) {
        this.#refreshing = null;
      }
    }
  }

  async checkAccess(): Promise<void> {
    if (!this.#snapshot.signedIn) return;
    try {
      const token = await this.getIdToken();
      const response = await fetch(`${this.#snapshot.gatewayURL}/v1/access`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) return;
      const reply = (await response.json()) as {
        readonly email?: string;
        readonly access?: string;
      };
      this.#emit({
        waitlisted: reply.access === "waitlist",
        ...(typeof reply.email === "string" && reply.email.length > 0
          ? { email: reply.email }
          : {}),
        failure: null,
      });
    } catch (error) {
      this.#emit({
        failure: error instanceof Error ? error.message : "Could not check Friday Cloud access.",
      });
    }
  }
}

async function exchangeRefreshToken(refreshToken: string): Promise<TokenExchangeReply> {
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  }).toString();
  const response = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(FRIDAY_FIREBASE_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    },
  );
  if (!response.ok) {
    throw new Error("Your sign-in ended. Sign in again.");
  }
  return (await response.json()) as TokenExchangeReply;
}

export const fridayCloudAccount = new FridayCloudAccountController();

export function useFridayCloudAccount(): FridayCloudAccountSnapshot {
  return useSyncExternalStore(fridayCloudAccount.subscribe, fridayCloudAccount.getSnapshot);
}
