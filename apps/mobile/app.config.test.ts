import { afterEach, expect, it, vi } from "vite-plus/test";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod", ""])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.kristianvastveit.friday", "friday"],
  ["development", "com.kristianvastveit.friday.dev", "friday-dev"],
  ["preview", "com.kristianvastveit.friday.preview", "friday-preview"],
  ["production", "com.kristianvastveit.friday", "friday"],
])("keeps Friday's native identity for APP_VARIANT=%j", async (value, identifier, scheme) => {
  const config = await loadConfig(value);
  expect(config.name).toBe("Friday");
  expect(config.scheme).toBe(scheme);
  expect(config.ios?.appleTeamId).toBe("CVJWS3US42");
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  expect(config.plugins).toContainEqual([
    "expo-sharing",
    expect.objectContaining({
      ios: expect.objectContaining({
        extensionBundleIdentifier: `${identifier}.share`,
        appGroupId: `group.${identifier}`,
      }),
    }),
  ]);
  expect(config.plugins).toContainEqual([
    "expo-widgets",
    expect.objectContaining({
      bundleIdentifier: `${identifier}.widget`,
      groupIdentifier: `group.${identifier}`,
    }),
  ]);
  expect(config.updates).toEqual({ enabled: false });
});
