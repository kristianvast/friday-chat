import { describe, expect, it } from "vite-plus/test";
import {
  parseOmoCompactCommand,
  parseOmoDiscoveredCommands,
  withOmoBuiltinSlashCommands,
} from "./commands.ts";
import { OMO_CAPABILITIES } from "./capabilities.ts";
import { presets, runtimeModes } from "./launch.ts";

describe("provider-omo rich RPC parity", () => {
  it("exposes full rich thread capabilities", () => {
    expect(OMO_CAPABILITIES.streaming.streamsAssistantText).toBe(true);
    expect(OMO_CAPABILITIES.streaming.streamsReasoning).toBe(true);
    expect(OMO_CAPABILITIES.streaming.streamsToolOutput).toBe(true);
    expect(OMO_CAPABILITIES.tools.emitsToolStarted).toBe(true);
    expect(OMO_CAPABILITIES.tools.emitsToolCompleted).toBe(true);
    expect(OMO_CAPABILITIES.tools.emitsToolOutput).toBe(true);
    expect(OMO_CAPABILITIES.tools.supportsMcpTools).toBe(true);
    expect(OMO_CAPABILITIES.turns.supportsActiveSteering).toBe(true);
    expect(OMO_CAPABILITIES.turns.supportsQueuedMessages).toBe(true);
    expect(OMO_CAPABILITIES.approvals.supportsCommandApproval).toBe(true);
    expect(OMO_CAPABILITIES.approvals.supportsFileChangeApproval).toBe(true);
    expect(OMO_CAPABILITIES.planning.supportsStructuredQuestions).toBe(true);
    expect(OMO_CAPABILITIES.subagents.supportsSubagents).toBe(true);
    expect(OMO_CAPABILITIES.threads.canRollbackThread).toBe(true);
    expect(OMO_CAPABILITIES.threads.canForkThread).toBe(true);
  });

  it("maps all three runtime modes to OmO native permission presets", () => {
    expect(runtimeModes).toEqual(["approval-required", "auto-accept-edits", "full-access"]);
    expect(presets["approval-required"]).toBe("ask");
    expect(presets["auto-accept-edits"]).toBe("accept-edits");
    expect(presets["full-access"]).toBe("full-access");
  });

  it("splits discovered OmO commands cleanly into slashCommands and skills", () => {
    const parsed = parseOmoDiscoveredCommands({
      commands: [
        { name: "compact", description: "Compact conversation" },
        {
          name: "skill:bun",
          source: "skill",
          description: "Bun skill",
          sourceInfo: { scope: "global", path: "/tmp/bun/SKILL.md" },
        },
        {
          name: "frontend",
          source: "skill",
          description: "Frontend skill",
          sourceInfo: { scope: "workspace", path: "/tmp/frontend/SKILL.md" },
        },
        { name: "ulw", description: "Ultrawork mode" },
      ],
    });
    expect(parsed.slashCommands.map((c) => c.name)).toEqual(["compact", "ulw"]);
    expect(parsed.skills.map((s) => ({ name: s.name, scope: s.scope }))).toEqual([
      { name: "bun", scope: "user" },
      { name: "frontend", scope: "project" },
    ]);
  });

  it("advertises builtin /compact even when OmO get_commands omits it", () => {
    const withBuiltin = withOmoBuiltinSlashCommands([{ name: "ulw" }]);
    expect(withBuiltin.map((c) => c.name)).toEqual(["compact", "ulw"]);

    const deduped = withOmoBuiltinSlashCommands([{ name: "ulw" }, { name: "compact" }]);
    expect(deduped.map((c) => c.name)).toEqual(["compact", "ulw"]);
  });

  it("parses bare /compact and /compact with custom instructions only", () => {
    expect(parseOmoCompactCommand("/compact")).toEqual({});
    expect(parseOmoCompactCommand("  /compact   keep notes  ")).toEqual({
      customInstructions: "keep notes",
    });
    expect(parseOmoCompactCommand("/compactify")).toBeNull();
    expect(parseOmoCompactCommand("please /compact")).toBeNull();
  });
});
