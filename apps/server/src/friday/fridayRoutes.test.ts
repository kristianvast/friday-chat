// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AuthProvidersManageScope, AuthSessionId } from "@t3tools/contracts";
import {
  hasCustomLanes,
  resetLaneModels,
  type FridayModelRouting,
} from "@t3tools/shared/fridayModelLanes";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { describe, expect, it } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { createFridayComputerUseService } from "./fridayComputerUseService.ts";
import { createFridayPaths } from "./fridayPaths.ts";
import { makeFridayRoutes } from "./fridayRoutes.ts";

async function fixture(
  run: (
    paths: ReturnType<typeof createFridayPaths>,
    fetch: (path: string, method?: string, value?: unknown) => Promise<Response>,
  ) => Promise<void>,
  allowWithoutAuth = true,
) {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-routes-"));
  const paths = createFridayPaths({ homeDir, repoRoot: homeDir, env: {} });
  const router = HttpRouter.toWebHandler(makeFridayRoutes(paths, { allowWithoutAuth }), {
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

describe("Friday HTTP routes", () => {
  it("fails closed when EnvironmentAuth is missing", async () => {
    await fixture(async (_paths, fetch) => {
      expect((await fetch("/auth/providers")).status).toBe(401);
    }, false);
  });

  it("uses the supplied EnvironmentAuth session and requires the route scope", async () => {
    const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-auth-route-"));
    const paths = createFridayPaths({ homeDir, repoRoot: homeDir, env: {} });
    const authenticate = Layer.mock(EnvironmentAuth.EnvironmentAuth, {
      authenticateHttpRequest: (request) =>
        Effect.succeed({
          sessionId: AuthSessionId.make("fixture-session"),
          subject: "fixture-user",
          method: "bearer-access-token",
          scopes:
            request.headers["authorization"] === "Bearer fixture-owner"
              ? [AuthProvidersManageScope]
              : [],
        }),
    });
    const router = HttpRouter.toWebHandler(
      makeFridayRoutes(paths).pipe(Layer.provide(authenticate)),
      { disableLogger: true },
    );
    try {
      const url = "http://localhost/api/friday/auth/providers";
      expect((await router.handler(new Request(url))).status).toBe(403);
      const response = await router.handler(
        new Request(url, { headers: { authorization: "Bearer fixture-owner" } }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toContainEqual(expect.objectContaining({ id: "openai" }));
    } finally {
      await router.dispose();
      await NodeFSP.rm(homeDir, { recursive: true, force: true });
    }
  });

  it("atomically stores API keys privately, masks every API response, and deletes credentials", async () => {
    await fixture(async (paths, fetch) => {
      const key = "test-a-credential-z91x";
      const created = await fetch("/auth/api-key", "POST", { providerId: "openai", apiKey: key });
      expect(created.status).toBe(200);
      expect(await created.json()).toMatchObject({ maskedKey: "test...z91x" });
      expect((await NodeFSP.stat(paths.authJsonPath)).mode & 0o777).toBe(0o600);
      expect(JSON.parse(await NodeFSP.readFile(paths.authJsonPath, "utf8"))).toEqual({
        openai: { type: "api_key", key },
      });
      const listed = await fetch("/auth/providers");
      const raw = await listed.text();
      expect(raw).not.toContain(key);
      expect(JSON.parse(raw)).toContainEqual(
        expect.objectContaining({
          id: "openai",
          authType: "api_key",
          connected: true,
          maskedKey: "test...z91x",
        }),
      );
      expect((await fetch("/auth/provider/openai", "DELETE")).status).toBe(200);
      expect(JSON.parse(await NodeFSP.readFile(paths.authJsonPath, "utf8"))).toEqual({});
      expect((await fetch("/auth/provider/openai", "DELETE")).status).toBe(404);
      expect(
        (await fetch("/auth/api-key", "POST", { providerId: "openai", apiKey: "" })).status,
      ).toBe(400);
    });
  });

  it("verifies custom credentials against a model list without forwarding them through redirects", async () => {
    let redirected = false;
    const upstream = NodeHttp.createServer((request, response) => {
      if (request.url === "/redirect/models") {
        response.writeHead(302, { location: "/target" }).end();
      } else if (request.url === "/target") {
        redirected = true;
        response.end();
      } else if (
        request.url === "/v1/models" &&
        request.headers.authorization === "Bearer test-secret"
      ) {
        response
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ data: [{ id: "local-model" }] }));
      } else {
        response.writeHead(401).end();
      }
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    try {
      const address = upstream.address();
      if (!address || typeof address === "string")
        throw new Error("Missing scratch HTTP listener.");
      const origin = `http://127.0.0.1:${address.port}`;
      await fixture(async (_paths, fetch) => {
        const request = { providerId: "scratch-provider", apiKey: "test-secret" };
        const verify = await fetch("/auth/verify", "POST", { ...request, baseUrl: `${origin}/v1` });
        expect(await verify.json()).toMatchObject({ ok: true, status: 200, modelsCount: 1 });
        const redirect = await fetch("/auth/verify", "POST", {
          ...request,
          baseUrl: `${origin}/redirect`,
        });
        expect(await redirect.json()).toMatchObject({ ok: false });
        expect(redirected).toBe(false);
      });
    } finally {
      upstream.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        upstream.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it("preserves unrelated configuration and reads a live JSONL catalog through the model route", async () => {
    await fixture(async (paths, fetch) => {
      await NodeFSP.mkdir(NodePath.dirname(paths.omoConfigPath), { recursive: true });
      await NodeFSP.writeFile(
        paths.omoConfigPath,
        JSON.stringify({
          unknownFutureKey: { enabled: true },
          profiles: { "omo-desktop": { telemetry: { enabled: false } } },
          categories: { old: "one" },
        }),
      );
      const bin = NodePath.join(paths.repoRoot, ".friday-runtime", "omo", "bin", "friday-omo");
      await NodeFSP.mkdir(NodePath.dirname(bin), { recursive: true });
      await NodeFSP.writeFile(
        bin,
        `#!/bin/sh
IFS= read -r line
id=\${line#*\\"id\\":\\"}
id=\${id%%\\"*}
printf '{"type":"response","id":"%s","success":true,"data":{"models":[{"id":"model","provider":"fixture","name":"Fixture","reasoning":true}]}}\\n' "$id"
`,
        { mode: 0o700 },
      );
      const patch = {
        defaultModel: "fixture/model",
        categories: { code: { model: "fixture/model" } },
      };
      expect(
        (await fetch("/models/routing", "PUT", { ...patch, activeProfile: "daily-heavy" })).status,
      ).toBe(200);
      expect(JSON.parse(await NodeFSP.readFile(paths.omoConfigPath, "utf8"))).toEqual({
        unknownFutureKey: { enabled: true },
        profiles: { "omo-desktop": { telemetry: { enabled: false } } },
        categories: patch.categories,
        model_profile: "daily-heavy",
      });
      for (const settingsPath of paths.startupSettingsPaths) {
        expect(JSON.parse(await NodeFSP.readFile(settingsPath, "utf8"))).toEqual({
          defaultProvider: "fixture",
          defaultModel: "model",
        });
      }
      const read = await fetch("/models/routing?forceRefresh=true");
      expect(await read.json()).toEqual({
        ...patch,
        thinkingLevel: null,
        activeProfile: "daily-heavy",
        profiles: expect.any(Object),
        models: [{ id: "model", provider: "fixture", name: "Fixture", reasoning: true }],
        resolvedProfiles: {
          "daily-normal": {
            provider: "anthropic-subscription",
            model: "claude-sonnet-5-5",
            slug: "anthropic-subscription/claude-sonnet-5-5",
            name: "claude-sonnet-5-5",
            variant: "medium",
          },
          "daily-heavy": {
            provider: "anthropic-subscription",
            model: "claude-opus-5-5",
            slug: "anthropic-subscription/claude-opus-5-5",
            name: "claude-opus-5-5",
            variant: "high",
          },
          "geeky-normal": {
            provider: "friday-cloud",
            model: "gemini-4-neon",
            slug: "friday-cloud/gemini-4-neon",
            name: "gemini-4-neon",
            variant: "medium",
          },
          "geeky-heavy": {
            provider: "chatgpt-subscription",
            model: "gpt-6.1-sol",
            slug: "chatgpt-subscription/gpt-6.1-sol",
            name: "gpt-6.1-sol",
            variant: "high",
          },
        },
      });
      expect(
        (
          await fetch("/models/routing", "PUT", {
            profiles: {
              "daily-normal": {
                display_name: "Quick",
                models: [{ model: "fixture/model", variant: "high" }],
              },
            },
            modelPad: {
              labels: { daily: "Fast", geeky: "Deep", normal: "Light", heavy: "Full" },
            },
          })
        ).status,
      ).toBe(200);
      const overridden = (await (await fetch("/models/routing")).json()) as {
        readonly modelPad?: { readonly labels?: Record<string, string> };
        readonly resolvedProfiles: Record<string, unknown>;
      };
      expect(overridden.resolvedProfiles["daily-normal"]).toEqual({
        provider: "fixture",
        model: "model",
        slug: "fixture/model",
        name: "Fixture",
        variant: "high",
        displayName: "Quick",
        custom: true,
      });
      expect(overridden.modelPad).toEqual({
        labels: { daily: "Fast", geeky: "Deep", normal: "Light", heavy: "Full" },
      });
      expect((await fetch("/models/routing", "PUT", { modelPad: null })).status).toBe(200);
      const storedAfterReset = JSON.parse(
        await NodeFSP.readFile(paths.omoConfigPath, "utf8"),
      ) as Record<string, unknown>;
      expect("model_pad" in storedAfterReset).toBe(false);
    });
  });

  it("moves lanes still on Friday's previous defaults to the current ones and keeps the user's own", async () => {
    await fixture(async (paths, fetch) => {
      const oldDefault = [{ model: "anthropic/claude-old", variant: "medium" }];
      const custom = [{ model: "fixture/model", variant: "high" }];
      await NodeFSP.mkdir(NodePath.dirname(paths.omoConfigPath), { recursive: true });
      await NodeFSP.mkdir(NodePath.dirname(paths.laneDefaultsPath), { recursive: true });
      await NodeFSP.writeFile(
        paths.laneDefaultsPath,
        JSON.stringify({ "daily-normal": oldDefault }),
      );
      await NodeFSP.writeFile(
        paths.omoConfigPath,
        JSON.stringify({
          model_profiles: {
            "daily-normal": { models: oldDefault },
            "daily-heavy": { models: custom },
            "geeky-normal": { display_name: "Mine" },
          },
        }),
      );
      expect((await fetch("/models/routing")).status).toBe(200);
      const profiles = JSON.parse(await NodeFSP.readFile(paths.omoConfigPath, "utf8"))
        .model_profiles as Record<string, { display_name?: string; models: { model: string }[] }>;
      expect(profiles["daily-normal"]!.models[0]!.model).toBe(
        "anthropic-subscription/claude-sonnet-5-5",
      );
      expect(profiles["daily-heavy"]!.models).toEqual(custom);
      expect(profiles["geeky-normal"]!.display_name).toBe("Mine");
      expect(profiles["geeky-normal"]!.models[0]!.model).toBe("friday-cloud/gemini-4-neon");
      expect(profiles["geeky-heavy"]!.models[0]!.model).toBe("chatgpt-subscription/gpt-6.1-sol");

      const before = (await (await fetch("/models/routing")).json()) as FridayModelRouting;
      expect(hasCustomLanes(before)).toBe(true);
      const reset = { profiles: resetLaneModels(before.profiles) };
      expect((await fetch("/models/routing", "PUT", reset)).status).toBe(200);
      const after = (await (await fetch("/models/routing")).json()) as FridayModelRouting;
      expect(hasCustomLanes(after)).toBe(false);
      expect(after.resolvedProfiles!["daily-heavy"]!.model).toBe("claude-opus-5-5");
      expect(after.profiles!["geeky-normal"]!["display_name"]).toBe("Mine");
    });
  });

  it("edits project MCP independently of global MCP and masks environment values", async () => {
    await fixture(async (paths, fetch) => {
      const projectCwd = NodePath.join(paths.homeDir, "project");
      await NodeFSP.mkdir(projectCwd);
      const request = {
        name: "test",
        scope: "project",
        projectCwd,
        config: { command: "program", env: { TOKEN: "secret-value" } },
      };
      expect((await fetch("/tools/mcp", "POST", request)).status).toBe(200);
      expect(
        (
          await fetch("/tools/mcp/toggle", "PUT", {
            name: "test",
            scope: "project",
            projectCwd,
            enabled: false,
          })
        ).status,
      ).toBe(200);
      const overview = await (
        await fetch(`/tools/overview?${new URLSearchParams({ projectCwd })}`)
      ).json();
      expect(overview).toMatchObject({
        mcpServers: [
          {
            name: "test",
            scope: "project",
            config: { disabled: true, env: { TOKEN: "••••" } },
          },
        ],
      });
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(projectCwd, ".mcp.json"), "utf8")),
      ).toMatchObject({
        mcpServers: { test: { enabled: false, disabled: true, env: { TOKEN: "secret-value" } } },
      });
      const { config: _config, ...target } = request;
      expect((await fetch("/tools/mcp", "DELETE", target)).status).toBe(200);
      expect(
        await (await fetch(`/tools/overview?${new URLSearchParams({ projectCwd })}`)).json(),
      ).toMatchObject({ mcpServers: [] });
    });
  });

  it("keeps Casual's add-ons and MCP servers in its own folder and shares a server with secrets", async () => {
    await fixture(async (paths, fetch) => {
      const casual = NodePath.join(paths.homeDir, ".friday", "agents", "casual");
      const read = async (path: string) => JSON.parse(await NodeFSP.readFile(path, "utf8"));
      const config = { command: "program", args: ["--mcp"], env: { TOKEN: "secret-value" } };
      expect(
        (await fetch("/casual/tools/mcp", "POST", { name: "notes", scope: "global", config }))
          .status,
      ).toBe(200);
      expect(
        (await fetch("/casual/tools/addons", "PUT", { id: "mcp", enabled: false })).status,
      ).toBe(200);
      expect(
        (await fetch("/casual/tools/addons", "PUT", { id: "memory", enabled: false })).status,
      ).toBe(404);
      expect(await read(NodePath.join(casual, "settings.json"))).toEqual({
        disabledBuiltinExtensions: ["mcp"],
      });

      expect(await (await fetch("/casual/tools/overview")).json()).toMatchObject({
        mcpServers: [{ name: "notes", source: "casual", shared: false }],
        addons: expect.not.arrayContaining([expect.objectContaining({ group: "omo" })]),
      });
      expect(await (await fetch("/tools/overview")).json()).toMatchObject({ mcpServers: [] });

      const share = (shared: boolean) =>
        fetch("/casual/tools/mcp/share", "PUT", { name: "notes", shared });
      expect((await share(true)).status).toBe(200);
      expect(await read(paths.mcpJsonPath)).toEqual({ mcpServers: { notes: config } });
      expect(await (await fetch("/tools/overview")).json()).toMatchObject({
        mcpServers: [{ name: "notes", source: "omo", shared: true }],
      });
      expect((await share(false)).status).toBe(200);
      expect(await read(paths.mcpJsonPath)).toEqual({ mcpServers: {} });
      expect(await read(NodePath.join(casual, "mcp.json"))).toEqual({
        mcpServers: { notes: config },
      });
    });
  });

  it("toggles OmO and engine add-ons plus bundled and local skills while preserving unrelated config", async () => {
    await fixture(async (paths, fetch) => {
      const pluginRoot = NodePath.join(paths.homeDir, "plugin");
      const bundledSkillDir = NodePath.join(pluginRoot, "skills", "frontend");
      const localSkillDir = NodePath.join(paths.omoAgentDir, "skills", "local-helper");
      await NodeFSP.mkdir(bundledSkillDir, { recursive: true });
      await NodeFSP.mkdir(localSkillDir, { recursive: true });
      await NodeFSP.writeFile(NodePath.join(bundledSkillDir, "SKILL.md"), "# frontend\n");
      const localSkillPath = NodePath.join(localSkillDir, "SKILL.md");
      await NodeFSP.writeFile(localSkillPath, "# local\n");
      await NodeFSP.mkdir(NodePath.dirname(paths.omoConfigPath), { recursive: true });
      await NodeFSP.writeFile(paths.omoConfigPath, JSON.stringify({ keepMe: 42 }));
      await NodeFSP.writeFile(paths.agentSettingsPath, JSON.stringify({ theme: "dark" }));
      paths.env["OMO_PLUGIN_ROOT"] = pluginRoot;

      expect((await fetch("/tools/addons", "PUT", { id: "memory", enabled: false })).status).toBe(
        200,
      );
      expect(
        (await fetch("/tools/addons", "PUT", { id: "formatOnMutation", enabled: false })).status,
      ).toBe(200);
      expect((await fetch("/tools/addons", "PUT", { id: "mcp", enabled: false })).status).toBe(200);
      expect(
        (await fetch("/tools/addons", "PUT", { id: "unknown-id", enabled: false })).status,
      ).toBe(400);
      expect(
        (
          await fetch("/tools/skills", "PUT", {
            name: "frontend",
            source: "bundled",
            enabled: false,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch("/tools/skills", "PUT", {
            name: "local-helper",
            source: "omo",
            path: localSkillPath,
            enabled: false,
          })
        ).status,
      ).toBe(200);

      expect(JSON.parse(await NodeFSP.readFile(paths.omoConfigPath, "utf8"))).toEqual({
        keepMe: 42,
        memory: { enabled: false },
        formatOnMutation: { mode: "off" },
        disabled_skills: ["frontend"],
      });
      expect(JSON.parse(await NodeFSP.readFile(paths.agentSettingsPath, "utf8"))).toEqual({
        theme: "dark",
        disabledBuiltinExtensions: ["mcp"],
        skills: [`-${localSkillPath}`],
      });

      const overview = await (await fetch("/tools/overview")).json();
      expect(overview).toMatchObject({
        addons: expect.arrayContaining([
          expect.objectContaining({ id: "memory", enabled: false }),
          expect.objectContaining({ id: "mcp", enabled: false }),
        ]),
        skills: expect.arrayContaining([
          expect.objectContaining({ name: "frontend", source: "bundled", enabled: false }),
          expect.objectContaining({ name: "local-helper", source: "omo", enabled: false }),
        ]),
      });

      await NodeFSP.writeFile(`${paths.omoConfigPath}c`, "{}\n");
      expect((await fetch("/tools/addons", "PUT", { id: "memory", enabled: true })).status).toBe(
        409,
      );
    });
  });

  it("searches the npm Pi package catalog and installs or removes packages inside the agent dir", async () => {
    const registry = NodeHttp.createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/-/v1/search") {
        response.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            total: 1,
            objects: [
              {
                package: {
                  name: "@fixture/pi-demo",
                  version: "1.2.0",
                  description: "Fixture Pi extension package",
                  keywords: ["pi-package"],
                  publisher: { username: "tester" },
                  links: { npm: "https://www.npmjs.com/package/@fixture/pi-demo" },
                },
              },
            ],
          }),
        );
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => registry.listen(0, "127.0.0.1", resolve));
    const binDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-npm-bin-"));
    try {
      const address = registry.address();
      if (!address || typeof address === "string") throw new Error("Missing registry port.");
      const fakeNpm = NodePath.join(binDir, "npm");
      await NodeFSP.writeFile(
        fakeNpm,
        `#!/bin/sh
set -eu
cmd="$1"
shift
prefix=""
ignore_scripts="0"
pkg=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --prefix) prefix="$2"; shift 2 ;;
    --ignore-scripts) ignore_scripts="1"; shift ;;
    --) shift; pkg="$1"; shift ;;
    -*) shift ;;
    *) pkg="$1"; shift ;;
  esac
done
[ "$ignore_scripts" = "1" ] || exit 2
if [ "$cmd" = "install" ]; then
  dir="$prefix/node_modules/$pkg"
  mkdir -p "$dir/extensions"
  printf '{"name":"%s","version":"1.2.0","description":"Installed fixture","pi":{"extensions":["./extensions"]}}\\n' "$pkg" > "$dir/package.json"
elif [ "$cmd" = "uninstall" ]; then
  rm -rf "$prefix/node_modules/$pkg"
fi
`,
        { mode: 0o700 },
      );

      await fixture(async (paths, fetch) => {
        paths.env["FRIDAY_NPM_REGISTRY"] = `http://127.0.0.1:${address.port}`;
        paths.engineEnv["PATH"] = `${binDir}:${process.env["PATH"] ?? ""}`;

        const beforeSearch = await (await fetch("/tools/packages/search?query=demo")).json();
        expect(beforeSearch).toMatchObject({
          total: 1,
          packages: [{ name: "@fixture/pi-demo", installed: false }],
        });

        expect(
          (await fetch("/tools/packages/install", "POST", { packageName: "../escape" })).status,
        ).toBe(400);

        const installed = await fetch("/tools/packages/install", "POST", {
          packageName: "@fixture/pi-demo",
        });
        expect(installed.status).toBe(200);
        expect(await installed.json()).toMatchObject({
          source: "npm:@fixture/pi-demo",
          name: "@fixture/pi-demo",
          version: "1.2.0",
          installedOnDisk: true,
          resources: ["extensions"],
        });
        expect(JSON.parse(await NodeFSP.readFile(paths.agentSettingsPath, "utf8"))).toMatchObject({
          packages: ["npm:@fixture/pi-demo"],
        });

        const afterSearch = await (await fetch("/tools/packages/search?query=demo")).json();
        expect(afterSearch).toMatchObject({
          packages: [expect.objectContaining({ name: "@fixture/pi-demo", installed: true })],
        });

        const removed = await fetch("/tools/packages", "DELETE", {
          source: "npm:@fixture/pi-demo",
        });
        expect(removed.status).toBe(200);
        expect(JSON.parse(await NodeFSP.readFile(paths.agentSettingsPath, "utf8"))).toMatchObject({
          packages: [],
        });
      });
    } finally {
      await NodeFSP.rm(binDir, { recursive: true, force: true });
      registry.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        registry.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it("reads, edits and searches Markdown without permitting traversal or symlink paths", async () => {
    await fixture(async (paths, fetch) => {
      const root = paths.memoryStores.friday;
      await NodeFSP.mkdir(root, { recursive: true });
      const outside = NodePath.join(paths.homeDir, "outside.md");
      await NodeFSP.writeFile(outside, "private");
      await NodeFSP.symlink(outside, NodePath.join(root, "linked.md"));
      for (const path of ["../outside.md", "linked.md"]) {
        expect(
          (await fetch(`/memory/file?${new URLSearchParams({ storeId: "friday", path })}`)).status,
        ).toBe(400);
        expect(
          (await fetch("/memory/file", "PUT", { storeId: "friday", path, content: "blocked" }))
            .status,
        ).toBe(400);
      }
      expect(await NodeFSP.readFile(outside, "utf8")).toBe("private");
      const file = { storeId: "friday", path: "note.md" };
      expect(
        (await fetch("/memory/file", "PUT", { ...file, content: "Header\nAlpha Beta" })).status,
      ).toBe(200);
      expect(await (await fetch(`/memory/file?${new URLSearchParams(file)}`)).json()).toEqual({
        path: "note.md",
        content: "Header\nAlpha Beta",
      });
      expect(await (await fetch("/memory/search?storeId=friday&query=BETA")).json()).toEqual([
        { path: "note.md", line: 2, snippet: "Alpha Beta" },
      ]);
      expect(await (await fetch("/memory/tree?storeId=friday")).json()).toEqual([
        { path: "note.md", type: "file" },
      ]);
    });
  });

  it("toggles gates and requires explicit actions to approve or capture a session", async () => {
    let captures = 0;
    const computer = createFridayComputerUseService({
      permissions: async () => ({
        screenRecording: "granted",
        accessibility: "unsupported",
        microphone: "unsupported",
      }),
      capture: async () => {
        captures++;
        return "data:image/png;base64,fixture";
      },
      secureInput: async () => false,
    });
    expect(await computer.updateSafetyGates({ confirmPayment: false })).toMatchObject({
      safetyGates: { confirmPayment: false, confirm2FA: true, confirmDestructive: true },
    });
    await expect(computer.controlSession({ action: "approve" })).rejects.toMatchObject({
      status: 409,
    });
    await computer.controlSession({ action: "start" });
    expect(computer.requestApproval("confirmPayment", "Confirm payment")).toBe(false);
    expect(computer.requestApproval("confirm2FA", "Confirm identity")).toBe(true);
    expect((await computer.getComputerUseStatus()).session.state).toBe("waiting_approval");
    expect((await computer.controlSession({ action: "deny" })).session.state).toBe("paused");
    expect((await computer.controlSession({ action: "resume" })).session.state).toBe("running");
    expect(captures).toBe(0);
    expect((await computer.controlSession({ action: "capture" })).screenshotDataUrl).toBe(
      "data:image/png;base64,fixture",
    );
    expect(captures).toBe(1);
    expect(await computer.controlSession({ action: "stop" })).toMatchObject({
      session: { state: "idle" },
      screenshotDataUrl: null,
    });
  });

  it("pauses instead of capturing when secure input is enabled", async () => {
    let captured = false;
    const computer = createFridayComputerUseService({
      permissions: async () => ({
        screenRecording: "granted",
        accessibility: "unsupported",
        microphone: "unsupported",
      }),
      secureInput: async () => true,
      capture: async () => {
        captured = true;
        return "data:image/png;base64,fixture";
      },
    });
    await computer.controlSession({ action: "start" });
    await expect(computer.controlSession({ action: "capture" })).rejects.toMatchObject({
      status: 409,
    });
    expect(await computer.getComputerUseStatus()).toMatchObject({
      session: { state: "paused" },
      screenshotDataUrl: null,
    });
    expect(captured).toBe(false);
  });
});
