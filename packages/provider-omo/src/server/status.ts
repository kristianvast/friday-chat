import type { ServerProviderModel } from "@t3tools/contracts";
import { connectOmo, record, string } from "./rpc.ts";
import {
  parseOmoDiscoveredCommands,
  withOmoBuiltinSlashCommands,
  type OmoDiscoveredCommands,
} from "./commands.ts";
import { omoModelCapabilities } from "./modelCapabilities.ts";

// selectModel sends no set_model for a slug without "/", so this runs on OmO's own default.
export const OMO_DEFAULT_MODEL: ServerProviderModel = {
  slug: "default",
  name: "Default",
  isCustom: false,
  isDefault: true,
  capabilities: null,
};

export async function discoverOmo(input: {
  binary: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}) {
  const rpc = connectOmo({
    ...input,
    ephemeral: true,
    maxOutputBytes: 20 * 1024 * 1024,
    onExit() {},
    onEvent() {},
  });
  try {
    const [catalog, commands, state] = await Promise.all(
      ["get_available_models", "get_commands", "get_state"].map((type) =>
        rpc.request({ type }, input.signal),
      ),
    );
    const rows = record(catalog).models;
    if (!Array.isArray(rows) || !Array.isArray(record(commands).commands))
      throw new Error("Invalid OmO catalog");
    const stateRecord = record(state);
    const providers = new Set<string>();
    const models: ServerProviderModel[] = [];
    for (const raw of rows) {
      const model = record(raw);
      const id = string(model.id);
      const provider = string(model.provider);
      if (!id || !provider) continue;
      providers.add(provider);
      models.push({
        slug: `${provider}/${id}`,
        name: string(model.name) ?? id,
        subProvider: provider,
        isCustom: false,
        capabilities: omoModelCapabilities(model, stateRecord.thinkingLevel),
      });
    }
    const subProviders = [...providers].map((name) => ({ name }));
    const running = record(stateRecord.model);
    const resolvesTo =
      string(running.provider) && string(running.id) ? `${running.provider}/${running.id}` : null;
    const discovered = parseOmoDiscoveredCommands(commands);
    return {
      models: [resolvesTo ? { ...OMO_DEFAULT_MODEL, resolvesTo } : OMO_DEFAULT_MODEL, ...models],
      subProviders,
      slashCommands: withOmoBuiltinSlashCommands(discovered.slashCommands),
      skills: discovered.skills,
    };
  } finally {
    rpc.close();
  }
}

export async function discoverOmoCommandsForCwd(input: {
  binary: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}): Promise<OmoDiscoveredCommands> {
  const rpc = connectOmo({
    ...input,
    ephemeral: true,
    maxOutputBytes: 20 * 1024 * 1024,
    onExit() {},
    onEvent() {},
  });
  try {
    const commands = await rpc.request({ type: "get_commands" }, input.signal);
    if (!Array.isArray(record(commands).commands)) throw new Error("Invalid OmO commands");
    const discovered = parseOmoDiscoveredCommands(commands);
    return {
      slashCommands: withOmoBuiltinSlashCommands(discovered.slashCommands),
      skills: discovered.skills,
    };
  } finally {
    rpc.close();
  }
}
