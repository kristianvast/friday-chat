// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const CASUAL_AGENT_FOLDER = "~/.friday/agents/casual";

const SHARED_SIGN_INS = [
  "auth.json",
  "models.json",
  "models-store.json",
  "anthropic-subscription",
  "anthropic-subscription-claude",
];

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

const FRIDAY_APP = "/Applications/Friday.app/Contents/MacOS/Friday";

const CASUAL_SYSTEM_PROMPT = `You are Friday in Casual mode: a plain coding agent for quick questions and small jobs.

Answer directly and keep it short. Use your tools when they help; read a file before you change it. Big, long-running work belongs in Complex.
`;

const COMPLEX_START = "<!-- friday -->";
const COMPLEX_END = "<!-- /friday -->";
const COMPLEX_RULES = `${COMPLEX_START}
Before editing, look through the relevant code and files first, then use the question tool to ask about the choices that are still open.

When the user asks something, in a question's free-text answer or in a prompt, answer it at the top of your next question in the question tool, so the answer shows on the card. If no question is left, answer in plain text.

When the user asks you to build something and you find an existing app, site or tool that already does much of it, name it and ask in the question tool whether to reverse engineer it with REA and build from what you learn, or to build from scratch. If they choose REA and its tools are missing, install everything it needs yourself: \`npm install -g rea-agents\`, then add \`"rea": { "type": "stdio", "command": "<full path from command -v rea>", "args": ["mcp"], "exposure": "search" }\` to \`mcpServers\` in \`~/.omo/agent/mcp.json\`, run \`rea doctor\` and install the engines it reports for that target. Until a new session loads the server, use the \`rea\` CLI (\`rea --llms\` lists its commands).
${COMPLEX_END}`;

const exists = (path: string) => NodeFS.lstatSync(path, { throwIfNoEntry: false }) !== undefined;

function writeOnce(path: string, content: string) {
  if (!exists(path)) NodeFS.writeFileSync(path, content, "utf8");
}

export function ensureComplexRules(homeDir = NodeOS.homedir()): void {
  const shared = NodePath.join(homeDir, ".omo", "agent");
  if (!exists(shared)) return;
  const path = NodePath.join(shared, "AGENTS.md");
  const current = exists(path) ? NodeFS.readFileSync(path, "utf8") : "";
  const start = current.indexOf(COMPLEX_START);
  const end = start < 0 ? -1 : current.indexOf(COMPLEX_END, start);
  const lead = current.trimEnd();
  const next =
    end < 0
      ? `${lead ? `${lead}\n\n` : ""}${COMPLEX_RULES}\n`
      : current.slice(0, start) + COMPLEX_RULES + current.slice(end + COMPLEX_END.length);
  if (next !== current) NodeFS.writeFileSync(path, next, "utf8");
}

function linkOnce(target: string, path: string) {
  if (!exists(path) && exists(target)) NodeFS.symlinkSync(target, path);
}

export function mirrorProjectFolder(cwd: string): void {
  const friday = NodePath.join(cwd, ".friday");
  const omo = NodePath.join(cwd, ".omo");
  if (exists(omo) && !exists(friday)) NodeFS.symlinkSync(".omo", friday);
  else if (exists(friday) && !exists(omo)) NodeFS.symlinkSync(".friday", omo);
}

function sharedDefaults(sharedDir: string): Record<string, unknown> {
  try {
    const shared: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(sharedDir, "settings.json"), "utf8"),
    );
    if (typeof shared !== "object" || shared === null) return {};
    return Object.fromEntries(
      Object.entries(shared).filter(([key]) =>
        ["defaultProvider", "defaultModel", "defaultThinkingLevel", "retry"].includes(key),
      ),
    );
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && "code" in error)) return {};
    throw error;
  }
}

export function ensureAgentFolders(homeDir = NodeOS.homedir()): void {
  const shared = NodePath.join(homeDir, ".omo", "agent");
  const agents = NodePath.join(homeDir, ".friday", "agents");
  const casual = NodePath.join(agents, "casual");
  NodeFS.mkdirSync(NodePath.join(casual, "extensions"), { recursive: true });
  for (const name of SHARED_SIGN_INS) {
    linkOnce(NodePath.join(shared, name), NodePath.join(casual, name));
  }
  writeOnce(
    NodePath.join(casual, "settings.json"),
    `${JSON.stringify(
      {
        ...sharedDefaults(shared),
        disabledBuiltinExtensions: CASUAL_OFF,
        todo: { firstTurnPlan: "off" },
      },
      null,
      2,
    )}\n`,
  );
  writeOnce(NodePath.join(casual, "SYSTEM.md"), CASUAL_SYSTEM_PROMPT);
  const mcpServers = exists(FRIDAY_APP) ? { friday: { command: FRIDAY_APP, args: ["--mcp"] } } : {};
  writeOnce(NodePath.join(casual, "mcp.json"), `${JSON.stringify({ mcpServers }, null, 2)}\n`);
  ensureComplexRules(homeDir);
  linkOnce(shared, NodePath.join(agents, "complex"));
}
