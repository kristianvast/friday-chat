export const GEMINI_4_PROMPT_SOURCE = `
const GEMINI_4_PATTERN = /(?:^|[/@:._\\s-])gemini[._\\s-]?4(?:$|[/@:._\\s-])/i;

const GEMINI_4_ROUTING_LINE =
  "The line is plain prose, and the tool calls that start the work follow it in the same response;";

const GEMINI_4_WORKING_OPENING = [
  "Writing code is your superpower. Solve a step with one \`eval\` cell rather than a parade of one-off tool calls: every session tool is reachable as \`tool.<name>(...)\`, so the cell reads, searches, inspects, runs commands, and edits files with real control flow (loops, branches, per-item try/catch) and fires independent lookups at once through \`parallel(thunks)\`. Bias toward breadth when context is thin: pull in anything loosely relevant in that wave instead of serially later, and reduce in the kernel to the facts the decision needs, keeping every failed or missing item verbatim.",
  "Sort the step before writing the cell: independent reads, searches, probes, and edits share one cell; a call whose input depends on an unseen result, a deploy, an approval, or a destructive command runs one action at a time, each checked against its intended state. When the result must be seen rather than read (a page, image, or layout), make one change, render it, look, then make the next. A direct tool call is the exception for a single call that settles the step or needs approval; never fill missing parameters with placeholders.",
].join("\\n\\n");

const GEMINI_4_ERROR_BULLET =
  '- Never silently swallow errors. Retry a transient failure (timeout, rate limit, "try again") as is; on any other failure change the strategy or arguments - never repeat the same failed call, and never shotgun-debug with unrelated edits.';

const GEMINI_4_UPDATES_SECTION = [
  "## Updates",
  "",
  "Do not write \`Ask:\` / \`wanted:\` / \`For you:\` / \`Now:\` / \`Next:\` handoff blocks - even if a loaded skill (such as ultrawork) asks for them. During a run, after a tool wave that meaningfully changes what you know or finishes a phase, write one concise plain-prose line stating what you found or completed and what you are doing next, in the same response as the next tool calls. Write every reply and todo label in the user's language (named in their instructions, else the one they write in).",
].join("\\n");

const GEMINI_4_ULTRAWORK_EXECUTION_RULE =
  "- During execution: after a step that meaningfully changes what you know or finishes a phase, write one concise plain-prose line stating what you found or completed and what you are doing next; do not write Ask / wanted / For you / Now / Next handoff blocks.";

const GEMINI_4_FINAL_STYLE =
  "Final message of a change is plain prose for a reader who did not watch: state the outcome first in complete sentences, then how it was verified; keep every required fact, drop detail that does not change what the reader does next.";

const GEMINI_4_SEARCH_GROUNDING = [
  "## Search Grounding",
  "",
  'Today\\'s date is in the environment context and your training data ends before it: when a query is time-sensitive, form search queries from that date, and search before answering about anything "latest"; facts that cannot change need no search.',
].join("\\n");

const CLAUDE_HANDOFF_TEMPLATE =
  "Ask: [the user's original request] - wanted: [the outcome they asked for]. For you: [what they need to know now - ledger N/M done, findings, blockers]. Now: [the todo task in progress]. Next: [the next open task].";

const CLAUDE_HANDOFF_MULTILINE = [
  "Ask: [the user's original request] - wanted: [the outcome they asked for].",
  "",
  "For you: [what they need to know now - ledger N/M done, findings, blockers].",
  "",
  "Now: [the todo task in progress].",
  "",
  "Next: [the next open task].",
  "",
  "Put Ask:, For you:, Now:, and Next: on separate paragraphs (separated by a blank line), never on the same line.",
].join("\\n");

const GPT_HANDOFF_TEMPLATE =
  "[Outcome so far] toward [the user's original ask and the result they wanted]. You need: [ledger N/M done, findings, blockers]. Now: [todo task in progress]. Next: [next open task].";

const GPT_HANDOFF_MULTILINE = [
  "[Outcome so far] toward [the user's original ask and the result they wanted].",
  "",
  "You need: [ledger N/M done, findings, blockers].",
  "",
  "Now: [todo task in progress].",
  "",
  "Next: [next open task].",
  "",
  "Put You need:, Now:, and Next: on separate paragraphs (separated by a blank line), never on the same line.",
].join("\\n");

export function formatMultilineHandoffSection(prompt, options) {
  if (typeof prompt !== "string" || !prompt) return prompt;
  if (options?.customPrompt) return prompt;
  if (options?.surface === "chat") return prompt;
  if (!prompt.includes("## Handoff")) return prompt;

  let next = prompt;
  if (next.includes(CLAUDE_HANDOFF_TEMPLATE)) {
    next = next.replace(CLAUDE_HANDOFF_TEMPLATE, CLAUDE_HANDOFF_MULTILINE);
  }
  if (next.includes(GPT_HANDOFF_TEMPLATE)) {
    next = next.replace(GPT_HANDOFF_TEMPLATE, GPT_HANDOFF_MULTILINE);
  }
  return next;
}

export function isGemini4Model(model) {
  if (!model || typeof model !== "object") return false;
  return (
    (typeof model.id === "string" && GEMINI_4_PATTERN.test(model.id)) ||
    (typeof model.name === "string" && GEMINI_4_PATTERN.test(model.name))
  );
}

function modelDisplayName(model) {
  if (typeof model?.name === "string" && model.name.trim()) {
    return model.name.replace(/\\s*\\([^)]*\\)\\s*$/, "").trim();
  }
  const id = typeof model?.id === "string" ? model.id.split("/").pop() ?? model.id : "Gemini 4";
  return id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => (/^\\d/.test(part) ? part : part[0].toUpperCase() + part.slice(1)))
    .join(" ");
}

function hasTool(options, prompt, name) {
  if (Array.isArray(options?.selectedTools)) return options.selectedTools.includes(name);
  if (name === "eval") return prompt.includes("\\n## Tool Guidelines") || prompt.includes("\`eval\`");
  return false;
}

export function optimizeGemini4SystemPrompt(prompt, model, options) {
  if (typeof prompt !== "string" || !prompt) return prompt;
  if (options?.customPrompt) return prompt;
  if (options?.surface === "chat") return prompt;
  if (!prompt.includes("## Intent Gate") && !prompt.includes("## Handoff")) return prompt;

  let next = prompt;

  if (!/^You are [^\\n]+ running on /m.test(next)) {
    next = next.replace(
      /^(You are [^\\n]+?, a coding agent)\\.(\\s+)/,
      "$1 running on " + modelDisplayName(model) + ".$2",
    );
  }

  next = next.replace(
    /^(?:The line|Line) keeps your reading transparent;/m,
    GEMINI_4_ROUTING_LINE,
  );

  if (hasTool(options, next, "eval")) {
    next = next.replace(
      /^Independent calls \\(reads, searches, listings, diagnostics\\)[^\\n]*$/m,
      GEMINI_4_WORKING_OPENING,
    );
  }

  next = next.replace(
    /^- Never swallow errors silently; no shotgun debugging \\(unrelated edits, blind retries\\)\\.$/m,
    GEMINI_4_ERROR_BULLET,
  );

  next = next.replace(/## Handoff\\n[\\s\\S]*?(?=\\n## Style\\b)/, GEMINI_4_UPDATES_SECTION + "\\n");
  next = next.replace(
    /Final message of a change opens with [^\\n]*Handoff block[^\\n]*?what the reader does next\\./,
    GEMINI_4_FINAL_STYLE,
  );

  next = next.replace(
    /\\*\\*EXECUTION HAPPENS HERE\\.\\*\\* ([^\\n]+?) on THIS machine: match commands, paths, package managers, parallel pool sizes to the workstation above\\. Code you WRITE may target another machine; anything you RUN executes HERE\\./,
    "$1 on this workstation; match commands, paths, package managers, and parallel pool sizes to it. Code you write may target another machine; code you run always runs here.",
  );

  if (hasTool(options, next, "web_search") && !next.includes("## Search Grounding")) {
    const anchor = next.search(/\\n\\n(?:## User Instructions|## Project Context|The following skills|<workstation>)/);
    if (anchor >= 0) {
      next = next.slice(0, anchor) + "\\n\\n" + GEMINI_4_SEARCH_GROUNDING + next.slice(anchor);
    }
  }

  return next;
}

export function stripTodoHandoffCue(content) {
  if (!Array.isArray(content)) return undefined;
  let changed = false;
  const next = content.map((part) => {
    if (!part || part.type !== "text" || typeof part.text !== "string") return part;
    if (!part.text.includes("Handoff due:")) return part;
    const stripped = part.text.replace(/\\n*Handoff due:[^\\n]*/g, "").replace(/^\\n+/, "");
    if (stripped === part.text) return part;
    changed = true;
    return { ...part, text: stripped };
  });
  return changed ? next : undefined;
}

export function rewriteUltraworkHandoffRule(content) {
  if (!Array.isArray(content)) return undefined;
  let changed = false;
  const next = content.map((part) => {
    if (!part || part.type !== "text" || typeof part.text !== "string") return part;
    if (!part.text.includes("ultrawork") && !part.text.includes("ULTRAWORK MODE ENABLED")) {
      return part;
    }
    let text = part.text.replace(
      /- During execution: at every handoff[\\s\\S]*?nothing between handoffs\\./g,
      GEMINI_4_ULTRAWORK_EXECUTION_RULE,
    );
    text = text.replace(
      /Report at handoffs, not between them\\./g,
      "Give brief one-line plain-prose updates after meaningful steps instead of handoff blocks.",
    );
    if (text === part.text) return part;
    changed = true;
    return { ...part, text };
  });
  return changed ? next : undefined;
}

export function registerGemini4Prompt(api) {
  api.on(
    "before_agent_start",
    (event, ctx) => {
      const optimized = isGemini4Model(ctx?.model)
        ? optimizeGemini4SystemPrompt(
            event?.systemPrompt,
            ctx.model,
            event?.systemPromptOptions,
          )
        : formatMultilineHandoffSection(event?.systemPrompt, event?.systemPromptOptions);
      if (optimized === event?.systemPrompt) return;
      return { systemPrompt: optimized, systemPromptCache: "stable" };
    },
    { previewSafe: true },
  );

  api.on(
    "tool_result",
    (event, ctx) => {
      if (!isGemini4Model(ctx?.model)) return;
      if (event?.toolName === "todo") {
        const content = stripTodoHandoffCue(event.content);
        return content ? { content } : undefined;
      }
      if (event?.toolName === "read") {
        const content = rewriteUltraworkHandoffRule(event.content);
        return content ? { content } : undefined;
      }
      return;
    },
    { tools: ["todo", "read"] },
  );
}
`;

export function buildSessionExtension(options: {
  readonly mcp: boolean;
  readonly geminiPrompt: boolean;
}): string {
  const parts: string[] = [];
  if (options.geminiPrompt) {
    parts.push(GEMINI_4_PROMPT_SOURCE.trim());
  }
  const body: string[] = [];
  if (options.mcp) {
    body.push(
      `  api.registerMcpServer("t3-code", { type: "http", url: process.env.T3_MCP_URL,
    headers: { Authorization: process.env.T3_MCP_AUTH, "t3-tool-exposure": "deferred-proxy" } });`,
    );
  }
  if (options.geminiPrompt) {
    body.push("  registerGemini4Prompt(api);");
  }
  parts.push(`export default function (api) {\n${body.join("\n")}\n}`);
  return `${parts.join("\n\n")}\n`;
}
