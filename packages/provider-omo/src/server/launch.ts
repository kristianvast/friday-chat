import type { RuntimeMode } from "@t3tools/contracts";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import { withAgentDeviceEnvironment } from "@t3tools/provider-core/server/mcpSession";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const runtimeModes = ["approval-required", "auto-accept-edits", "full-access"] as const;
export const presets: Partial<Record<RuntimeMode, string>> = {
  "approval-required": "ask",
  "auto-accept-edits": "accept-edits",
  "full-access": "full-access",
};

// Register the per-thread endpoint in memory; no workspace config or permission hook.
const bridge = `export default function (api) {
  api.registerMcpServer("t3-code", { type: "http", url: process.env.T3_MCP_URL,
    headers: { Authorization: process.env.T3_MCP_AUTH, "t3-tool-exposure": "deferred-proxy" } });
}`;
export function sessionLaunchEnv(
  environment: NodeJS.ProcessEnv,
  config: McpProviderSessionConfig | undefined,
): NodeJS.ProcessEnv {
  return {
    ...withAgentDeviceEnvironment(environment, config),
    // auto_title_sessions: OmO names each session itself, as its own TUI does.
    OMO_RPC_CLIENT_CAPABILITIES:
      "question,interactive_user,extension_events,grant_select,auto_title_sessions",
    // A person chats here: extensions such as Friday's connector treat it like OmO's desktop app.
    OMO_NATIVE_SURFACE: "desktop",
    ...(config ? { T3_MCP_URL: config.endpoint, T3_MCP_AUTH: config.authorizationHeader } : {}),
  };
}

export const sessionLaunch = Effect.fn("Omo.sessionLaunch")(function* (
  environment: NodeJS.ProcessEnv,
  config: McpProviderSessionConfig | undefined,
) {
  const env = sessionLaunchEnv(environment, config);
  if (!config) return { env };
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-omo-" });
  const extension = path.join(dir, "t3-mcp.mjs");
  yield* fs.writeFileString(extension, bridge);
  return { extension, env };
});
