import { describe, expect, it } from "vite-plus/test";
import { parseOmoDiscoveredCommands } from "./commands.ts";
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
});
