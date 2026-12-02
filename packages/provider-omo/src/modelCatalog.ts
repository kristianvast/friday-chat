import { connectOmo, record } from "./server/rpc.ts";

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
      const { id, provider, name, reasoning, contextWindow } = record(value);
      return typeof id === "string" &&
        id.length > 0 &&
        typeof provider === "string" &&
        provider.length > 0
        ? [
            {
              id,
              provider,
              name: typeof name === "string" && name.length > 0 ? name : id,
              reasoning: reasoning === true,
              ...(typeof contextWindow === "number" ? { contextWindow } : {}),
            },
          ]
        : [];
    });
  } finally {
    rpc.close();
  }
}
