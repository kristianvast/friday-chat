// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { HttpRouter } from "effect/http";
import { describe, expect, it } from "vite-plus/test";

import { createFridayCodexBarService } from "./fridayCodexBarService.ts";
import { createFridayPaths } from "./fridayPaths.ts";
import { makeFridayRoutes } from "./fridayRoutes.ts";

async function withFixture(
  run: (
    paths: ReturnType<typeof createFridayPaths>,
    fetchRoute: (path: string, method?: string, value?: unknown) => Promise<Response>,
  ) => Promise<void>,
) {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-codexbar-"));
  const paths = createFridayPaths({ homeDir, repoRoot: homeDir, env: {} });
  const router = HttpRouter.toWebHandler(makeFridayRoutes(paths, { allowWithoutAuth: true }), {
    disableLogger: true,
  });
  try {
    await run(paths, (path, method = "GET", value) =>
      router.handler(
        new Request(`http://localhost/api/friday${path}`, {
          method,
          ...(value === undefined
            ? {}
            : { headers: { "content-type": "application/json" }, body: JSON.stringify(value) }),
        }),
      ),
    );
  } finally {
    await router.dispose();
    await NodeFSP.rm(homeDir, { recursive: true, force: true });
  }
}

describe("Friday CodexBar route & models.json", () => {
  it("strips secret fields from codexbar config.json and parses live usage windows", async () => {
    const binDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-codexbar-bin-"));
    try {
      const fakeCli = NodePath.join(binDir, "codexbar");
      const sampleUsage = [
        {
          provider: "claude",
          source: "oauth",
          account: "omo native",
          rateWindowLabels: { primary: "Session", secondary: "Weekly" },
          pace: {
            secondary: {
              willLastToReset: false,
              summary: "12% in deficit | Runs out in 3d",
            },
          },
          usage: {
            accountEmail: "omo native",
            loginMethod: "max",
            updatedAt: "2026-12-03T18:00:00Z",
            primary: {
              windowMinutes: 300,
              usedPercent: 14,
              resetsAt: "2026-12-03T22:00:00Z",
              resetDescription: "10:00 PM",
            },
            secondary: {
              windowMinutes: 10080,
              usedPercent: 39,
              resetsAt: "2026-12-08T20:00:00Z",
              resetDescription: "Dec 8 at 8:00 PM",
            },
            extraRateWindows: [
              {
                id: "claude-weekly-fable",
                title: "Fable only",
                window: {
                  windowMinutes: 10080,
                  usedPercent: 44,
                  resetsAt: "2026-12-08T20:00:00Z",
                  resetDescription: "Dec 8 at 8:00 PM",
                },
              },
            ],
          },
        },
      ];
      await NodeFSP.writeFile(
        fakeCli,
        `#!/bin/sh
printf '%s\\n' '${JSON.stringify(sampleUsage)}'
`,
        { mode: 0o700 },
      );

      await withFixture(async (paths, fetchRoute) => {
        paths.env["PATH"] = binDir;
        const cfgPath = NodePath.join(paths.homeDir, ".config", "codexbar", "config.json");
        await NodeFSP.mkdir(NodePath.dirname(cfgPath), { recursive: true });
        await NodeFSP.writeFile(
          cfgPath,
          JSON.stringify({
            version: 1,
            providers: [
              {
                id: "claude",
                enabled: true,
                source: "auto",
                cookies: "SECRET_COOKIE_VALUE_XYZ",
                apiKey: "SECRET_API_KEY_123",
                keys: { primary: "SECRET_KEY_NESTED" },
                tokenAccounts: {
                  version: 1,
                  activeIndex: 0,
                  accounts: [
                    {
                      id: "acc-1",
                      label: "omo native",
                      token: "SUPER_SECRET_OAUTH_TOKEN_999",
                      addedAt: 1700000000,
                    },
                  ],
                },
              },
              {
                id: "google-api",
                enabled: true,
                pluginSecrets: {
                  geminiKey: "SECRET_PLUGIN_GEMINI_KEY_777",
                },
              },
              {
                id: "openai",
                enabled: false,
                token: "SECRET_DISABLED_TOKEN_555",
              },
            ],
          }),
        );

        const response = await fetchRoute("/usage/codexbar?forceRefresh=true");
        expect(response.status).toBe(200);
        const rawText = await response.text();

        for (const forbidden of [
          "SECRET_COOKIE_VALUE_XYZ",
          "SECRET_API_KEY_123",
          "SECRET_KEY_NESTED",
          "SUPER_SECRET_OAUTH_TOKEN_999",
          "SECRET_PLUGIN_GEMINI_KEY_777",
          "SECRET_DISABLED_TOKEN_555",
          "pluginSecrets",
          "tokenAccounts",
          "cookies",
        ]) {
          expect(rawText).not.toContain(forbidden);
        }

        const body = JSON.parse(rawText);
        expect(body).toMatchObject({
          installed: true,
          binaryPath: fakeCli,
          configExists: true,
          usageError: null,
          providers: [
            { id: "claude", enabled: true, source: "auto", accountLabels: ["omo native"] },
            { id: "google-api", enabled: true },
            { id: "openai", enabled: false },
          ],
          usage: [
            {
              provider: "claude",
              source: "oauth",
              account: "omo native",
              plan: "max",
              windows: [
                {
                  id: "primary",
                  label: "Session",
                  usedPercent: 14,
                  resetDescription: "10:00 PM",
                },
                {
                  id: "secondary",
                  label: "Weekly",
                  usedPercent: 39,
                  resetDescription: "Dec 8 at 8:00 PM",
                  paceSummary: "12% in deficit | Runs out in 3d",
                  willLastToReset: false,
                },
                {
                  id: "claude-weekly-fable",
                  label: "Fable only",
                  usedPercent: 44,
                  resetDescription: "Dec 8 at 8:00 PM",
                },
              ],
            },
          ],
        });
      });
    } finally {
      await NodeFSP.rm(binDir, { recursive: true, force: true });
    }
  });

  it("reports a clear error when codexbar fails while still returning sanitized config providers", async () => {
    const binDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-codexbar-err-"));
    try {
      const fakeCli = NodePath.join(binDir, "codexbar");
      await NodeFSP.writeFile(
        fakeCli,
        `#!/bin/sh
echo "Auth expired for codex" >&2
exit 1
`,
        { mode: 0o700 },
      );

      await withFixture(async (paths, fetchRoute) => {
        paths.env["PATH"] = binDir;
        const cfgPath = NodePath.join(paths.homeDir, ".config", "codexbar", "config.json");
        await NodeFSP.mkdir(NodePath.dirname(cfgPath), { recursive: true });
        await NodeFSP.writeFile(
          cfgPath,
          JSON.stringify({
            providers: [{ id: "codex", enabled: true, source: "auto", token: "TOP_SECRET" }],
          }),
        );

        const response = await fetchRoute("/usage/codexbar?forceRefresh=true");
        expect(response.status).toBe(200);
        const rawText = await response.text();
        expect(rawText).not.toContain("TOP_SECRET");
        expect(JSON.parse(rawText)).toMatchObject({
          installed: true,
          providers: [{ id: "codex", enabled: true, source: "auto" }],
          usage: [],
          usageError: "Auth expired for codex",
        });
      });
    } finally {
      await NodeFSP.rm(binDir, { recursive: true, force: true });
    }
  });

  it("reports clearly when CodexBar CLI is not installed", async () => {
    const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-codexbar-miss-"));
    try {
      const paths = createFridayPaths({ homeDir, repoRoot: homeDir, env: { PATH: "" } });
      const service = createFridayCodexBarService(paths, { fallbackPaths: [] });
      const overview = await service.getCodexBarOverview(true);
      expect(overview).toMatchObject({
        installed: false,
        binaryPath: null,
        configExists: false,
        providers: [],
        usage: [],
        usageError: expect.stringContaining("not installed"),
      });
    } finally {
      await NodeFSP.rm(homeDir, { recursive: true, force: true });
    }
  });

  it("lists all models.json providers without leaking API keys", async () => {
    await withFixture(async (paths, fetchRoute) => {
      await NodeFSP.mkdir(NodePath.dirname(paths.modelsJsonPath), { recursive: true });
      await NodeFSP.writeFile(
        paths.modelsJsonPath,
        JSON.stringify({
          providers: {
            google: {
              baseUrl: "https://generativelanguage.googleapis.com/v1beta",
              api: "google-generative-ai",
              apiKey: "SECRET_GOOGLE_MODELS_KEY_42",
              models: [{ id: "gemini-4-argon", name: "Gemini 4 Argon", reasoning: true }],
            },
            ollama: {
              baseUrl: "http://localhost:11434/v1",
              api: "openai-completions",
              apiKey: "SECRET_OLLAMA_KEY_99",
              models: [{ id: "qwen3.6", name: "Qwen 3.6" }],
            },
          },
        }),
      );

      const response = await fetchRoute("/auth/models-json");
      expect(response.status).toBe(200);
      const rawText = await response.text();
      expect(rawText).not.toContain("SECRET_GOOGLE_MODELS_KEY_42");
      expect(rawText).not.toContain("SECRET_OLLAMA_KEY_99");
      expect(JSON.parse(rawText)).toMatchObject({
        path: paths.modelsJsonPath,
        providers: [
          {
            id: "google",
            builtin: true,
            models: [{ id: "gemini-4-argon", name: "Gemini 4 Argon", reasoning: true }],
          },
          {
            id: "ollama",
            builtin: true,
            models: [{ id: "qwen3.6", name: "Qwen 3.6" }],
          },
        ],
      });
    });
  });
});
