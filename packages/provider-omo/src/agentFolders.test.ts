// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import {
  FRIDAY_CORE_NOTE,
  ensureAgentFolders,
  ensureComplexRules,
  mirrorProjectFolder,
  resolveFridayExecutable,
} from "./agentFolders.ts";
import { plainEngineArgs, withOmoAgentDirectory } from "./binary.ts";

it("links a project's .friday and .omo to whichever exists and leaves a bare project alone", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-project-folder-"));
  try {
    const project = async (name: string, existing?: string) => {
      const cwd = NodePath.join(root, name);
      await NodeFSP.mkdir(existing ? NodePath.join(cwd, existing) : cwd, { recursive: true });
      mirrorProjectFolder(cwd);
      mirrorProjectFolder(cwd);
      return cwd;
    };
    const hasOmo = await project("has-omo", ".omo");
    expect(await NodeFSP.readlink(NodePath.join(hasOmo, ".friday"))).toBe(".omo");
    const hasFriday = await project("has-friday", ".friday");
    expect(await NodeFSP.readlink(NodePath.join(hasFriday, ".omo"))).toBe(".friday");
    expect(await NodeFSP.readdir(await project("bare"))).toEqual([]);
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});

it("gives Casual its own folder on OmO's sign-ins and leaves the user's files alone", async () => {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-agent-folders-"));
  try {
    const shared = NodePath.join(homeDir, ".omo", "agent");
    const casual = NodePath.join(homeDir, ".friday", "agents", "casual");
    await NodeFSP.mkdir(shared, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(shared, "auth.json"), "{}");
    await NodeFSP.writeFile(
      NodePath.join(shared, "settings.json"),
      JSON.stringify({
        defaultModel: "sonnet",
        retry: {
          maxRetries: 2,
          modelFallback: true,
          fallbackChains: { "google/gemini-4-neon": ["google/gemini-4-carbon"] },
        },
        fallback: { circuitCooldownMs: 30_000 },
        terminal: { mouse: "off" },
        packages: ["../../projects/oppi/pi-extensions/oppi-mirror"],
      }),
    );

    ensureAgentFolders(homeDir);
    expect(await NodeFSP.readFile(NodePath.join(shared, "AGENTS.md"), "utf8")).toMatch(
      /^<!-- friday -->[^]*<!-- \/friday -->\n$/,
    );
    await NodeFSP.writeFile(NodePath.join(shared, "AGENTS.md"), "mine\n");
    await NodeFSP.writeFile(NodePath.join(casual, "SYSTEM.md"), "mine");
    await NodeFSP.writeFile(NodePath.join(casual, "extensions", "ask.ts"), "");
    const settingsPath = NodePath.join(casual, "settings.json");
    await NodeFSP.writeFile(
      settingsPath,
      JSON.stringify({
        ...JSON.parse(await NodeFSP.readFile(settingsPath, "utf8")),
        packages: ["npm:@pi/ask@1.2.0", { source: "../local-tool" }, "git:github.com/x/y"],
      }),
    );
    // Updating shared settings later re-syncs into Casual while keeping Casual's overrides and packages.
    await NodeFSP.writeFile(
      NodePath.join(shared, "settings.json"),
      JSON.stringify({
        defaultModel: "gemini-4-neon",
        retry: {
          maxRetries: 4,
          modelFallback: true,
          fallbackChains: {
            "google/gemini-4-neon": [
              "google/gemini-4-carbon",
              "anthropic-subscription/claude-opus-5-5",
            ],
          },
        },
        fallback: { circuitCooldownMs: 60_000 },
        terminal: { mouse: "off" },
        disabledBuiltinExtensions: ["custom-off"],
        packages: ["../../projects/oppi/pi-extensions/oppi-mirror"],
      }),
    );
    ensureAgentFolders(homeDir);

    expect(await NodeFSP.readlink(NodePath.join(casual, "auth.json"))).toBe(
      NodePath.join(shared, "auth.json"),
    );
    expect(await NodeFSP.readdir(casual)).not.toContain("models.json");
    expect(await NodeFSP.readFile(NodePath.join(casual, "SYSTEM.md"), "utf8")).toBe("mine");
    ensureComplexRules(homeDir);
    const agents = await NodeFSP.readFile(NodePath.join(shared, "AGENTS.md"), "utf8");
    expect(agents.startsWith("mine\n\n<!-- friday -->")).toBe(true);
    expect(agents.split("<!-- friday -->")).toHaveLength(2);
    const settings = JSON.parse(
      await NodeFSP.readFile(NodePath.join(casual, "settings.json"), "utf8"),
    );
    expect(settings.defaultModel).toBe("gemini-4-neon");
    expect(settings.retry).toEqual({
      maxRetries: 4,
      modelFallback: true,
      fallbackChains: {
        "google/gemini-4-neon": [
          "google/gemini-4-carbon",
          "anthropic-subscription/claude-opus-5-5",
        ],
      },
    });
    expect(settings.fallback).toEqual({ circuitCooldownMs: 60_000 });
    expect(settings.terminal).toEqual({ mouse: "off" });
    expect(settings.disabledBuiltinExtensions).toContain("rules");
    expect(settings.disabledBuiltinExtensions).toContain("custom-off");
    expect(settings.todo).toEqual({ firstTurnPlan: "off" });
    expect(settings.packages).toEqual([
      "npm:@pi/ask@1.2.0",
      { source: "../local-tool" },
      "git:github.com/x/y",
    ]);
    expect(await NodeFSP.readlink(NodePath.join(homeDir, ".friday", "agents", "complex"))).toBe(
      shared,
    );

    const env = withOmoAgentDirectory(
      {},
      { agentFolder: "~/.friday/agents/casual", plain: true },
      homeDir,
    );
    expect(env["OMO_CODING_AGENT_DIR"]).toBe(casual);
    const project = NodePath.join(homeDir, "project");
    await NodeFSP.mkdir(project);
    await NodeFSP.writeFile(NodePath.join(project, "AGENTS.md"), "rules");
    const systemPromptArgs = ["--system-prompt", NodePath.join(casual, "SYSTEM.md")];
    const extensionArgs = [
      "--extension",
      NodePath.join(casual, "extensions", "ask.ts"),
      "--extension",
      NodePath.join(casual, "npm", "node_modules", "@pi", "ask"),
      "--extension",
      NodePath.join(homeDir, ".friday", "agents", "local-tool"),
    ];
    const memory = NodePath.join(
      homeDir,
      ".omo",
      "memory",
      "agents",
      `project-${NodeCrypto.createHash("sha256").update(project).digest("hex").slice(0, 8)}`,
      "repo",
      "system",
    );
    await NodeFSP.mkdir(memory, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(memory, "human.md"), "person");
    await NodeFSP.writeFile(NodePath.join(memory, "self-aware.md"), "lessons");
    await NodeFSP.writeFile(NodePath.join(memory, "persona.md"), "complex only");
    const args = plainEngineArgs(env, project, homeDir);
    const appended = args.flatMap((arg, index) =>
      args[index - 1] === "--append-system-prompt" ? [arg] : [],
    );
    expect(appended[0]).toBe(NodePath.join(project, "AGENTS.md"));
    expect(appended.slice(2)).toEqual([
      NodePath.join(memory, "human.md"),
      NodePath.join(memory, "self-aware.md"),
    ]);
    expect(args.slice(0, 3)).toEqual(["--no-extensions", ...systemPromptArgs]);
    expect(args.slice(-extensionArgs.length)).toEqual(extensionArgs);
    expect(plainEngineArgs(env, homeDir, homeDir)).toEqual([
      "--no-extensions",
      ...systemPromptArgs,
      ...extensionArgs,
    ]);
    expect(plainEngineArgs(withOmoAgentDirectory({}), project, homeDir)).toEqual([]);

    const core = NodePath.join(homeDir, "friday-home", "memory", "core.md");
    await NodeFSP.mkdir(NodePath.dirname(core), { recursive: true });
    await NodeFSP.writeFile(core, "- From Finnoy\n");
    const withCard = { ...env, FRIDAY_HOME: NodePath.join(homeDir, "friday-home") };
    expect(
      plainEngineArgs(withCard, project, homeDir).slice(
        -extensionArgs.length - 4,
        -extensionArgs.length,
      ),
    ).toEqual(["--append-system-prompt", FRIDAY_CORE_NOTE, "--append-system-prompt", core]);
    ensureComplexRules(homeDir, withCard);
    const withCore = await NodeFSP.readFile(NodePath.join(shared, "AGENTS.md"), "utf8");
    expect(withCore).toContain(`${FRIDAY_CORE_NOTE}\n- From Finnoy\n<!-- /friday -->`);
    expect(withCore.split("<!-- friday -->")).toHaveLength(2);
  } finally {
    await NodeFSP.rm(homeDir, { recursive: true, force: true });
  }
});

it("resolves Friday executable paths per platform and wires Casual mcp.json when present", async () => {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-friday-exe-"));
  try {
    expect(resolveFridayExecutable({ homeDir, platform: "darwin", env: {} })).toBe(
      "/Applications/Friday.app/Contents/MacOS/Friday",
    );
    const localAppData = NodePath.join(homeDir, "AppDataLocal");
    expect(
      resolveFridayExecutable({ homeDir, platform: "win32", env: { LOCALAPPDATA: localAppData } }),
    ).toBe(NodePath.join(localAppData, "Programs", "Friday", "friday.exe"));
    const linuxExe = resolveFridayExecutable({ homeDir, platform: "linux", env: {} });
    expect(linuxExe).toBe(NodePath.join(homeDir, ".local", "bin", "friday"));

    await NodeFSP.mkdir(NodePath.dirname(linuxExe), { recursive: true });
    await NodeFSP.writeFile(linuxExe, "", { mode: 0o700 });
    ensureAgentFolders(homeDir, { platform: "linux", env: {} });
    const mcp = JSON.parse(
      await NodeFSP.readFile(
        NodePath.join(homeDir, ".friday", "agents", "casual", "mcp.json"),
        "utf8",
      ),
    );
    expect(mcp).toEqual({
      mcpServers: { friday: { command: linuxExe, args: ["--mcp"] } },
    });
  } finally {
    await NodeFSP.rm(homeDir, { recursive: true, force: true });
  }
});

it("gives Casual OmO's sign-ins on a new computer and on one where Casual started before the user signed in", async () => {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-agent-folders-new-"));
  try {
    const shared = NodePath.join(homeDir, ".omo", "agent");
    const casual = NodePath.join(homeDir, ".friday", "agents", "casual");
    ensureAgentFolders(homeDir, { platform: "darwin", env: {} });
    expect(await NodeFSP.readlink(NodePath.join(casual, "auth.json"))).toBe(
      NodePath.join(shared, "auth.json"),
    );

    await NodeFSP.rm(NodePath.join(casual, "auth.json"));
    await NodeFSP.writeFile(NodePath.join(casual, "auth.json"), '{"ollama":{"key":"own"}}');
    await NodeFSP.writeFile(NodePath.join(shared, "auth.json"), '{"google":{"key":"signed-in"}}');
    ensureAgentFolders(homeDir, { platform: "darwin", env: {} });
    expect(await NodeFSP.readlink(NodePath.join(casual, "auth.json"))).toBe(
      NodePath.join(shared, "auth.json"),
    );
    expect(JSON.parse(await NodeFSP.readFile(NodePath.join(casual, "auth.json"), "utf8"))).toEqual({
      ollama: { key: "own" },
      google: { key: "signed-in" },
    });
  } finally {
    await NodeFSP.rm(homeDir, { recursive: true, force: true });
  }
});

it("keeps Casual's sign-in and OmO's in step on Windows after either side replaces its file", async () => {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-agent-folders-win-"));
  try {
    const shared = NodePath.join(homeDir, ".omo", "agent", "auth.json");
    const casual = NodePath.join(homeDir, ".friday", "agents", "casual", "auth.json");
    const replace = async (file: string, content: string, at: number) => {
      await NodeFSP.writeFile(`${file}.tmp`, content);
      await NodeFSP.rename(`${file}.tmp`, file);
      await NodeFSP.utimes(file, at, at);
    };
    const sync = () => ensureAgentFolders(homeDir, { platform: "win32", env: {} });
    await NodeFSP.mkdir(NodePath.dirname(shared), { recursive: true });
    await replace(shared, "first", 1000);
    sync();
    expect(await NodeFSP.readFile(casual, "utf8")).toBe("first");

    await replace(shared, "refreshed by omo", 2000);
    sync();
    expect(await NodeFSP.readFile(casual, "utf8")).toBe("refreshed by omo");

    await replace(casual, "refreshed by casual", 3000);
    sync();
    expect(await NodeFSP.readFile(shared, "utf8")).toBe("refreshed by casual");
  } finally {
    await NodeFSP.rm(homeDir, { recursive: true, force: true });
  }
});
