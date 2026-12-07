export const BACKGROUND_RESET_THRESHOLD_MS = 60_000;

export interface BackgroundResetInput {
  readonly backgroundedAtMs: number | null;
  readonly returnedAtMs: number;
  readonly replying: boolean;
  readonly draft: string;
  readonly hasMessages: boolean;
  readonly thresholdMs?: number;
}

export function shouldStartNewChatOnReturn(input: BackgroundResetInput): boolean {
  if (input.backgroundedAtMs === null) return false;
  if (input.replying) return false;
  if (input.draft.trim().length > 0) return false;
  if (!input.hasMessages) return false;
  const threshold = input.thresholdMs ?? BACKGROUND_RESET_THRESHOLD_MS;
  return input.returnedAtMs - input.backgroundedAtMs >= threshold;
}
