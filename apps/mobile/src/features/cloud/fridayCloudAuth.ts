export interface FridayCloudTokenProvider {
  readonly getIdToken: () => Promise<string>;
}

let activeProvider: FridayCloudTokenProvider | null = null;

export function setFridayCloudTokenProvider(provider: FridayCloudTokenProvider | null): void {
  activeProvider = provider;
}

export function hasFridayCloudTokenProvider(): boolean {
  if (activeProvider !== null) return true;
  const envToken =
    typeof process !== "undefined" ? process.env.EXPO_PUBLIC_FRIDAY_CLOUD_ID_TOKEN?.trim() : "";
  return Boolean(envToken);
}

export async function getFridayCloudIdToken(): Promise<string> {
  if (activeProvider !== null) return activeProvider.getIdToken();
  const envToken =
    typeof process !== "undefined" ? process.env.EXPO_PUBLIC_FRIDAY_CLOUD_ID_TOKEN?.trim() : "";
  if (envToken) return envToken;
  throw new Error("Sign in to Friday Cloud first.");
}
