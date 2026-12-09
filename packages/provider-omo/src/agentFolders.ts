// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";

export const CASUAL_AGENT_FOLDER = "~/.friday/agents/casual";

const SHARED_SIGN_INS = [
  "auth.json",
  "models.json",
  "models-store.json",
  "anthropic-subscription",
  "anthropic-subscription-claude",
];

// OmO writes these itself on its first start, so they exist before Casual's first run and Casual links to them.
const SIGN_IN_FILES = ["auth.json", "models-store.json"];

const CASUAL_OFF = [
  "rules",
  "goal",
  "loop",
  "ttsr",
  "btw",
  "nested-agents-md",
  "hooks",
  "prompt-preset",
  "look-at",
  "video-in",
  "import-repro",
  "recommended-models",
  "history-search",
  "help",
  "redraws",
  "terminal",
];

export function resolveFridayExecutable({
  homeDir = NodeOS.homedir(),
  platform = HostProcess.Platform.defaultValue(),
  env = process.env,
}: {
  readonly homeDir?: string;
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
} = {}): string {
  if (platform === "darwin") return "/Applications/Friday.app/Contents/MacOS/Friday";
  if (platform === "win32") {
    const localAppData = env["LOCALAPPDATA"]?.trim() || NodePath.join(homeDir, "AppData", "Local");
    return NodePath.join(localAppData, "Programs", "Friday", "friday.exe");
  }
  return NodePath.join(homeDir, ".local", "bin", "friday");
}

export function defaultFridayHomeDir({
  homeDir = NodeOS.homedir(),
  env = process.env,
  platform = HostProcess.Platform.defaultValue(),
}: {
  readonly homeDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
} = {}): string {
  const override = env["FRIDAY_HOME"]?.trim();
  if (override) return override;
  if (platform === "darwin") {
    return NodePath.join(homeDir, "Library", "Application Support", "Friday");
  }
  if (platform === "win32") {
    const appData = env["APPDATA"]?.trim() || NodePath.join(homeDir, "AppData", "Roaming");
    return NodePath.join(appData, "Friday");
  }
  const xdgData = env["XDG_DATA_HOME"]?.trim() || NodePath.join(homeDir, ".local", "share");
  return NodePath.join(xdgData, "Friday");
}

/** Friday's core memory is the one card about the user that Friday and both agents share. */
export const FRIDAY_CORE_NOTE =
  "About the user, from Friday's core memory. Friday keeps it; to change a line, use friday_remember with kind core.";

export function fridayCorePath(homeDir = NodeOS.homedir(), env = process.env): string {
  return NodePath.join(defaultFridayHomeDir({ homeDir, env }), "memory", "core.md");
}

const CASUAL_SYSTEM_PROMPT = `You are Friday in Casual mode: a plain coding agent for quick questions and small jobs.

Answer directly and keep it short. Use your tools when they help; read a file before you change it. Big, long-running work belongs in Complex.
`;

const COMPLEX_START = "<!-- friday -->";
const COMPLEX_END = "<!-- /friday -->";
const COMPLEX_RULES = `Before editing, look through the relevant code and files first, then use the question tool to ask about the choices that are still open.

When the user asks something, in a question's free-text answer or in a prompt, answer it at the top of your next question in the question tool, so the answer shows on the card. If no question is left, answer in plain text.

When the user asks you to build something and you find an existing app, site or tool that already does much of it, name it and ask in the question tool whether to reverse engineer it with REA and build from what you learn, or to build from scratch. If they choose REA and its tools are missing, install everything it needs yourself: \`npm install -g rea-agents\`, then add \`"rea": { "type": "stdio", "command": "<full path from command -v rea>", "args": ["mcp"], "exposure": "search" }\` to \`mcpServers\` in \`~/.omo/agent/mcp.json\`, run \`rea doctor\` and install the engines it reports for that target. Until a new session loads the server, use the \`rea\` CLI (\`rea --llms\` lists its commands).`;

const exists = (path: string) => NodeFS.lstatSync(path, { throwIfNoEntry: false }) !== undefined;

function writeOnce(path: string, content: string) {
  if (!exists(path)) NodeFS.writeFileSync(path, content, "utf8");
}

export function ensureComplexRules(homeDir = NodeOS.homedir(), env = process.env): void {
  const shared = NodePath.join(homeDir, ".omo", "agent");
  if (!exists(shared)) return;
  const corePath = fridayCorePath(homeDir, env);
  const core = exists(corePath) ? NodeFS.readFileSync(corePath, "utf8").trim() : "";
  const block = [
    COMPLEX_START,
    COMPLEX_RULES,
    ...(core ? ["", FRIDAY_CORE_NOTE, core] : []),
    COMPLEX_END,
  ].join("\n");
  const path = NodePath.join(shared, "AGENTS.md");
  const current = exists(path) ? NodeFS.readFileSync(path, "utf8") : "";
  const start = current.indexOf(COMPLEX_START);
  const end = start < 0 ? -1 : current.indexOf(COMPLEX_END, start);
  const lead = current.trimEnd();
  const next =
    end < 0
      ? `${lead ? `${lead}\n\n` : ""}${block}\n`
      : current.slice(0, start) + block + current.slice(end + COMPLEX_END.length);
  if (next !== current) NodeFS.writeFileSync(path, next, "utf8");
}

// Windows shares a file as a hard link or a copy, and both stop following once either side
// replaces its file (OmO does when it refreshes a sign-in), so the newer one is copied over.
function syncNewer(a: string, b: string) {
  if (NodeFS.readFileSync(a).equals(NodeFS.readFileSync(b))) return;
  if (NodeFS.statSync(a).mtimeMs >= NodeFS.statSync(b).mtimeMs) NodeFS.copyFileSync(a, b);
  else NodeFS.copyFileSync(b, a);
}

// A Casual that started before the folders were shared wrote its own copy: what it holds moves into
// OmO's file and the link takes its place, so both agents use the same sign-ins.
function adopt(target: string, path: string) {
  const own = readJsonObject(path);
  const shared = readJsonObject(target);
  if (Object.keys(own).some((key) => !(key in shared)))
    NodeFS.writeFileSync(target, `${JSON.stringify({ ...own, ...shared }, null, 2)}\n`);
  NodeFS.rmSync(path);
}

function linkOnce(
  target: string,
  path: string,
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
) {
  if (!exists(target)) return;
  const sharedFile = NodeFS.statSync(target).isFile();
  if (platform === "win32" && exists(path) && sharedFile) {
    syncNewer(target, path);
    return;
  }
  if (sharedFile && exists(path) && !NodeFS.lstatSync(path).isSymbolicLink()) adopt(target, path);
  if (exists(path)) return;
  if (platform !== "win32") {
    NodeFS.symlinkSync(target, path);
    return;
  }
  if (NodeFS.statSync(target).isDirectory()) {
    NodeFS.symlinkSync(NodePath.resolve(target), path, "junction");
    return;
  }
  try {
    NodeFS.linkSync(target, path);
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      NodeFS.copyFileSync(target, path);
      return;
    }
    throw error;
  }
}

export function mirrorProjectFolder(
  cwd: string,
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
): void {
  const friday = NodePath.join(cwd, ".friday");
  const omo = NodePath.join(cwd, ".omo");
  if (platform === "win32") {
    if (exists(omo) && !exists(friday))
      NodeFS.symlinkSync(NodePath.resolve(omo), friday, "junction");
    else if (exists(friday) && !exists(omo))
      NodeFS.symlinkSync(NodePath.resolve(friday), omo, "junction");
    return;
  }
  if (exists(omo) && !exists(friday)) NodeFS.symlinkSync(".omo", friday);
  else if (exists(friday) && !exists(omo)) NodeFS.symlinkSync(".friday", omo);
}

function readJsonObject(path: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(path, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed));
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && "code" in error)) return {};
    throw error;
  }
}

function mergeCasualSettings(sharedDir: string, casualSettingsPath: string): string {
  const shared = readJsonObject(NodePath.join(sharedDir, "settings.json"));
  const existing = readJsonObject(casualSettingsPath);
  const {
    packages: _sharedPackages,
    disabledBuiltinExtensions: sharedDisabled,
    todo: sharedTodo,
    ...inherited
  } = shared;
  const disabledBuiltinExtensions = Array.from(
    new Set([
      ...(Array.isArray(sharedDisabled)
        ? sharedDisabled.filter((item): item is string => typeof item === "string")
        : []),
      ...CASUAL_OFF,
    ]),
  );
  const todoBase =
    typeof sharedTodo === "object" && sharedTodo !== null && !Array.isArray(sharedTodo)
      ? Object.fromEntries(Object.entries(sharedTodo))
      : {};
  const merged: Record<string, unknown> = {
    ...inherited,
    ...(existing["packages"] !== undefined ? { packages: existing["packages"] } : {}),
    disabledBuiltinExtensions,
    todo: { ...todoBase, firstTurnPlan: "off" },
  };
  return `${JSON.stringify(merged, null, 2)}\n`;
}

export function ensureAgentFolders(
  homeDir = NodeOS.homedir(),
  options: { readonly platform?: NodeJS.Platform; readonly env?: NodeJS.ProcessEnv } = {},
): void {
  const platform = options.platform ?? HostProcess.Platform.defaultValue();
  const env = options.env ?? process.env;
  const shared = NodePath.join(homeDir, ".omo", "agent");
  const agents = NodePath.join(homeDir, ".friday", "agents");
  const casual = NodePath.join(agents, "casual");
  NodeFS.mkdirSync(NodePath.join(casual, "extensions"), { recursive: true });
  NodeFS.mkdirSync(shared, { recursive: true });
  for (const name of SIGN_IN_FILES) {
    const path = NodePath.join(shared, name);
    if (!exists(path)) NodeFS.writeFileSync(path, "{}\n", { mode: 0o600 });
  }
  for (const name of SHARED_SIGN_INS) {
    linkOnce(NodePath.join(shared, name), NodePath.join(casual, name), platform);
  }
  const casualSettingsPath = NodePath.join(casual, "settings.json");
  const nextSettings = mergeCasualSettings(shared, casualSettingsPath);
  const currentSettings = exists(casualSettingsPath)
    ? NodeFS.readFileSync(casualSettingsPath, "utf8")
    : "";
  if (nextSettings !== currentSettings) {
    NodeFS.writeFileSync(casualSettingsPath, nextSettings, "utf8");
  }
  writeOnce(NodePath.join(casual, "SYSTEM.md"), CASUAL_SYSTEM_PROMPT);
  const fridayApp = resolveFridayExecutable({ homeDir, platform, env });
  const mcpServers = exists(fridayApp) ? { friday: { command: fridayApp, args: ["--mcp"] } } : {};
  writeOnce(NodePath.join(casual, "mcp.json"), `${JSON.stringify({ mcpServers }, null, 2)}\n`);
  ensureComplexRules(homeDir, env);
  linkOnce(shared, NodePath.join(agents, "complex"), platform);
}
