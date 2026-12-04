import { connectOmo, record, string } from "./server/rpc.ts";

export type OmoModel = {
  readonly id: string;
  readonly provider: string;
  readonly name: string;
  readonly reasoning: boolean;
  readonly contextWindow?: number;
};

export async function readOmoModels(input: {
  readonly binary: string;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
}): Promise<readonly OmoModel[]> {
  input.signal?.throwIfAborted();
  const rpc = connectOmo({
    ...input,
    ephemeral: true,
    maxOutputBytes: 20 * 1024 * 1024,
    onEvent: () => undefined,
    onExit: () => undefined,
  });
  try {
    const data = await rpc.request({ type: "get_available_models" }, input.signal, 8_000);
    const models = Array.isArray(data) ? data : record(data)["models"];
    if (!Array.isArray(models)) throw new Error("OmO reported an invalid model catalog.");
    return models.flatMap((value: unknown) => {
      const entry = record(value);
      const id = string(entry.id);
      const provider = string(entry.provider);
      if (!id || !provider) return [];
      return [
        {
          id,
          provider,
          name: string(entry.name) ?? id,
          reasoning: entry.reasoning === true,
          ...(typeof entry.contextWindow === "number"
            ? { contextWindow: entry.contextWindow }
            : {}),
        },
      ];
    });
  } finally {
    rpc.close();
  }
}
