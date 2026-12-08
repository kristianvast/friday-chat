// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

import { buildSessionExtension } from "./geminiPrompt.ts";

type ExtensionModule = {
  default: (api: FakeApi) => void;
  isGemini4Model: (model: unknown) => boolean;
  optimizeGemini4SystemPrompt: (
    prompt: string,
    model: unknown,
    options?: Record<string, unknown>,
  ) => string;
  formatMultilineHandoffSection: (prompt: string, options?: Record<string, unknown>) => string;
  stripTodoHandoffCue: (
    content: Array<{ type: string; text?: string }>,
  ) => Array<{ type: string; text?: string }> | undefined;
};

type FakeApi = {
  mcpServers: Array<{ name: string; config: unknown }>;
  handlers: Map<
    string,
    Array<{ handler: (event: unknown, ctx: unknown) => unknown; options?: unknown }>
  >;
  registerMcpServer: (name: string, config: unknown) => void;
  on: (
    event: string,
    handler: (event: unknown, ctx: unknown) => unknown,
    options?: unknown,
  ) => void;
};

async function loadEmittedExtension(options: {
  readonly mcp: boolean;
  readonly geminiPrompt: boolean;
}): Promise<{ mod: ExtensionModule; cleanup: () => Promise<void> }> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-gemini-ext-"));
  const file = NodePath.join(dir, "session.mjs");
  await NodeFSP.writeFile(file, buildSessionExtension(options), "utf8");
  const mod = (await import(NodeURL.pathToFileURL(file).href)) as ExtensionModule;
  return { mod, cleanup: () => NodeFSP.rm(dir, { recursive: true, force: true }) };
}

function makeFakeApi(): FakeApi {
  const api: FakeApi = {
    mcpServers: [],
    handlers: new Map(),
    registerMcpServer(name, config) {
      api.mcpServers.push({ name, config });
    },
    on(event, handler, options) {
      const list = api.handlers.get(event) ?? [];
      list.push({ handler, options });
      api.handlers.set(event, list);
    },
  };
  return api;
}

const DEFAULT_OMO_PROMPT = `You are OmO, a coding agent. Work indistinguishable from a careful senior engineer's.

## Intent Gate

Open every turn with one short routing line:

I read this as [intent] - [plan]. I'll stop when [the observable condition that ends this turn].

Line keeps your reading transparent; only user's explicit request commits you to implementation. Stop condition = observable end state, not step count; once it holds, deliver final message, stop. Never surface other prompt scaffolding to user.

## Working the Task

Independent calls (reads, searches, listings, diagnostics) -> one parallel wave; thin context -> go wide now, pull anything loosely relevant, not serially later. Edits + result-dependent calls -> one at a time, each compared with intended state; result must be seen -> render after each change, look before next. Never fill missing parameters with placeholders.

Memory of file contents unreliable: read before claiming, re-read before editing.

## Hard Limits

- No git commit unless user explicitly asked.
- Never swallow errors silently; no shotgun debugging (unrelated edits, blind retries).

## Handoff

Handoff moments: multi-task todo list created (same message after routing line, or next one), each todo phase change, blocker or plan change, end of a turn that changed something. Routing line is not one; an answer stays an answer even after tool calls. First weigh original ask + what user needs now; then one short block:

Ask: [the user's original request] - wanted: [the outcome they asked for]. For you: [what they need to know now - ledger N/M done, findings, blockers]. Now: [the todo task in progress]. Next: [the next open task].

Labels Ask, wanted, For you, Now, Next: exactly as written. Between handoffs: work without narration.

## Style

Plain literal language. Final message of a change opens with Handoff block; For you = for a reader who did not watch: outcome in complete sentences, then how verified; keep every required fact, drop only detail that does not change what the reader does next.

## User Instructions

Custom user instructions here.

<workstation>
- OS: darwin
</workstation>
**EXECUTION HAPPENS HERE.** \`eval\` executes on THIS machine: match commands, paths, package managers, parallel pool sizes to the workstation above. Code you WRITE may target another machine; anything you RUN executes HERE.`;

it("matches Gemini 4 models and skips Claude, GPT, and earlier Gemini generations", async () => {
  const { mod, cleanup } = await loadEmittedExtension({ mcp: true, geminiPrompt: true });
  try {
    expect(mod.isGemini4Model({ id: "gemini-4-neon" })).toBe(true);
    expect(mod.isGemini4Model({ id: "google/gemini-4-neon" })).toBe(true);
    expect(mod.isGemini4Model({ id: "gemini-4-carbon", name: "Gemini 4 Carbon" })).toBe(true);
    expect(mod.isGemini4Model({ id: "gemini-4-hydrogen" })).toBe(true);
    expect(mod.isGemini4Model({ id: "gemini-4-argon" })).toBe(true);
    expect(mod.isGemini4Model({ id: "custom", name: "Gemini 4 Neon (Friday Cloud)" })).toBe(true);

    expect(mod.isGemini4Model({ id: "claude-opus-5-5" })).toBe(false);
    expect(mod.isGemini4Model({ id: "gpt-6.2-sol" })).toBe(false);
    expect(mod.isGemini4Model({ id: "gemini-3.8-flash" })).toBe(false);
    expect(mod.isGemini4Model({ id: "gemini-2.5-pro" })).toBe(false);
    expect(mod.isGemini4Model(undefined)).toBe(false);
  } finally {
    await cleanup();
  }
});

it("optimizes OmO's default prompt for Gemini 4 Neon and replaces Handoff with 1-line Updates", async () => {
  const { mod, cleanup } = await loadEmittedExtension({ mcp: true, geminiPrompt: true });
  try {
    const api = makeFakeApi();
    mod.default(api);
    expect(api.mcpServers).toHaveLength(1);

    const beforeStart = api.handlers.get("before_agent_start")?.[0];
    expect(beforeStart?.options).toEqual({ previewSafe: true });

    const model = { id: "gemini-4-neon", name: "Gemini 4 Neon (Friday Cloud)" };
    const options = { selectedTools: ["read", "edit", "eval", "web_search", "todo"] };

    const result = beforeStart?.handler(
      { systemPrompt: DEFAULT_OMO_PROMPT, systemPromptOptions: options },
      { model },
    ) as { systemPrompt: string; systemPromptCache: string };

    expect(result.systemPromptCache).toBe("stable");
    const out = result.systemPrompt;

    expect(out).toContain("You are OmO, a coding agent running on Gemini 4 Neon.");
    expect(out).toContain(
      "The line is plain prose, and the tool calls that start the work follow it in the same response;",
    );
    expect(out).toContain("Writing code is your superpower.");
    expect(out).toContain('Retry a transient failure (timeout, rate limit, "try again") as is;');
    expect(out).not.toContain("## Handoff");
    expect(out).not.toContain("Ask: [the user's original request]");
    expect(out).not.toContain("Between handoffs: work without narration.");
    expect(out).toContain("## Updates");
    expect(out).toContain(
      "Final message of a change is plain prose for a reader who did not watch:",
    );
    expect(out).not.toContain("**EXECUTION HAPPENS HERE.**");
    expect(out).toContain(
      "`eval` executes on this workstation; match commands, paths, package managers, and parallel pool sizes to it.",
    );
    expect(out).toContain("## Search Grounding");
    expect(out.indexOf("## Search Grounding")).toBeLessThan(out.indexOf("## User Instructions"));

    expect(mod.optimizeGemini4SystemPrompt(out, model, options)).toBe(out);
  } finally {
    await cleanup();
  }
});

it("splits Handoff labels onto separate paragraphs for Claude and GPT while leaving custom prompts and chat surface untouched", async () => {
  const { mod, cleanup } = await loadEmittedExtension({ mcp: false, geminiPrompt: true });
  try {
    const api = makeFakeApi();
    mod.default(api);
    expect(api.mcpServers).toHaveLength(0);

    const beforeStart = api.handlers.get("before_agent_start")?.[0]?.handler;
    const claudeResult = beforeStart?.(
      { systemPrompt: DEFAULT_OMO_PROMPT, systemPromptOptions: { selectedTools: ["eval"] } },
      { model: { id: "claude-opus-5-5" } },
    ) as { systemPrompt: string; systemPromptCache: string };

    expect(claudeResult.systemPromptCache).toBe("stable");
    expect(claudeResult.systemPrompt).toContain(
      "Ask: [the user's original request] - wanted: [the outcome they asked for].\n\nFor you: [what they need to know now - ledger N/M done, findings, blockers].\n\nNow: [the todo task in progress].\n\nNext: [the next open task].",
    );
    expect(claudeResult.systemPrompt).toContain(
      "Put Ask:, For you:, Now:, and Next: on separate paragraphs (separated by a blank line), never on the same line.",
    );
    expect(claudeResult.systemPrompt).not.toContain(
      "wanted: [the outcome they asked for]. For you:",
    );
    expect(claudeResult.systemPrompt).toContain("## Handoff");
    expect(claudeResult.systemPrompt).not.toContain("Writing code is your superpower.");
    expect(mod.formatMultilineHandoffSection(claudeResult.systemPrompt)).toBe(
      claudeResult.systemPrompt,
    );

    const gptPrompt = `## Handoff\n\nAt a handoff - first work out what the user asked for and what they need to know now, then open with one block:\n\n[Outcome so far] toward [the user's original ask and the result they wanted]. You need: [ledger N/M done, findings, blockers]. Now: [todo task in progress]. Next: [next open task].\n\nNow and Next are todo labels verbatim.`;
    const gptResult = beforeStart?.(
      { systemPrompt: gptPrompt, systemPromptOptions: { selectedTools: ["eval"] } },
      { model: { id: "gpt-6.2-sol" } },
    ) as { systemPrompt: string; systemPromptCache: string };

    expect(gptResult.systemPromptCache).toBe("stable");
    expect(gptResult.systemPrompt).toContain(
      "[Outcome so far] toward [the user's original ask and the result they wanted].\n\nYou need: [ledger N/M done, findings, blockers].\n\nNow: [todo task in progress].\n\nNext: [next open task].",
    );
    expect(gptResult.systemPrompt).toContain(
      "Put You need:, Now:, and Next: on separate paragraphs (separated by a blank line), never on the same line.",
    );
    expect(mod.formatMultilineHandoffSection(gptResult.systemPrompt)).toBe(gptResult.systemPrompt);

    expect(
      beforeStart?.(
        {
          systemPrompt: DEFAULT_OMO_PROMPT,
          systemPromptOptions: { customPrompt: "You are Friday in Casual mode." },
        },
        { model: { id: "claude-opus-5-5" } },
      ),
    ).toBeUndefined();

    expect(
      beforeStart?.(
        {
          systemPrompt: DEFAULT_OMO_PROMPT,
          systemPromptOptions: { customPrompt: "You are Friday in Casual mode." },
        },
        { model: { id: "gemini-4-neon" } },
      ),
    ).toBeUndefined();

    expect(
      beforeStart?.(
        { systemPrompt: DEFAULT_OMO_PROMPT, systemPromptOptions: { surface: "chat" } },
        { model: { id: "claude-opus-5-5" } },
      ),
    ).toBeUndefined();

    expect(
      beforeStart?.(
        { systemPrompt: DEFAULT_OMO_PROMPT, systemPromptOptions: { surface: "chat" } },
        { model: { id: "gemini-4-neon" } },
      ),
    ).toBeUndefined();
  } finally {
    await cleanup();
  }
});

it("strips Handoff due cues from todo tool results for Gemini 4 while keeping reminders and other models intact", async () => {
  const { mod, cleanup } = await loadEmittedExtension({ mcp: true, geminiPrompt: true });
  try {
    const api = makeFakeApi();
    mod.default(api);
    const onToolResult = api.handlers.get("tool_result")?.[0]?.handler;

    const todoContent = [
      {
        type: "text",
        text: `Ask: optimize prompt\nNow: Task A (Phase 1)\nNext: Task B (Phase 1)\n\nHandoff due: the plan exists. Before your next tool call, write the Ask / For you / Now / Next block.\n<system-reminder>\nKeep going.\n</system-reminder>`,
      },
    ];

    const neonResult = onToolResult?.(
      { toolName: "todo", content: todoContent },
      { model: { id: "gemini-4-neon" } },
    ) as { content: Array<{ type: string; text: string }> };

    expect(neonResult.content[0]?.text).not.toContain("Handoff due:");
    expect(neonResult.content[0]?.text).toContain("Now: Task A (Phase 1)");
    expect(neonResult.content[0]?.text).toContain("<system-reminder>");

    expect(
      onToolResult?.(
        { toolName: "todo", content: todoContent },
        { model: { id: "claude-opus-5-5" } },
      ),
    ).toBeUndefined();

    expect(
      onToolResult?.(
        { toolName: "read", content: todoContent },
        { model: { id: "gemini-4-neon" } },
      ),
    ).toBeUndefined();
  } finally {
    await cleanup();
  }
});

it("rewrites ultrawork skill handoff rules when read by Gemini 4 while leaving other models intact", async () => {
  const { mod, cleanup } = await loadEmittedExtension({ mcp: true, geminiPrompt: true });
  try {
    const api = makeFakeApi();
    mod.default(api);
    const onToolResult = api.handlers.get("tool_result")?.[0]?.handler;

    const ultraworkContent = [
      {
        type: "text",
        text: `<ultrawork-mode>
Report at handoffs, not between them.
# Output discipline
- First line literally: \`ULTRAWORK MODE ENABLED!\`
- During execution: at every handoff - todo phase change, blocker,
  plan change, before a long pass - one handoff block composed after
  weighing what the user asked and needs to know now: Ask / wanted /
  For you (ledger, evidence paths, PASS/FAIL, reviewer verdict) /
  Now / Next; nothing between handoffs.
</ultrawork-mode>`,
      },
    ];

    const neonResult = onToolResult?.(
      { toolName: "read", content: ultraworkContent },
      { model: { id: "gemini-4-neon" } },
    ) as { content: Array<{ type: string; text: string }> };

    expect(neonResult.content[0]?.text).not.toContain("nothing between handoffs.");
    expect(neonResult.content[0]?.text).not.toContain("Report at handoffs, not between them.");
    expect(neonResult.content[0]?.text).toContain(
      "do not write Ask / wanted / For you / Now / Next handoff blocks.",
    );
    expect(neonResult.content[0]?.text).toContain("ULTRAWORK MODE ENABLED!");

    expect(
      onToolResult?.(
        { toolName: "read", content: ultraworkContent },
        { model: { id: "claude-opus-5-5" } },
      ),
    ).toBeUndefined();
  } finally {
    await cleanup();
  }
});
