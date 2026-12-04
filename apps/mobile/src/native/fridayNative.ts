import { requireOptionalNativeModule } from "expo";

export interface VoiceStateEvent {
  readonly phase: "connecting" | "listening" | "speaking" | "ended";
  readonly line: string;
  readonly inputLevel: number;
  readonly outputLevel: number;
  readonly muted: boolean;
  readonly error?: string;
}

export interface VoiceToolCallEvent {
  readonly callId: string;
  readonly name: string;
  readonly argsJson: string;
}

export interface VoiceTranscriptEvent {
  readonly messages: ReadonlyArray<{ readonly role: "user" | "friday"; readonly text: string }>;
}

interface FridayNativeEvents {
  readonly onVoiceState: VoiceStateEvent;
  readonly onVoiceToolCall: VoiceToolCallEvent;
  readonly onVoiceTranscript: VoiceTranscriptEvent;
}

interface FridayNativeModuleSpec {
  getLaunchArg(key: string): string | null;
  mirrorDebugOverrides(): void;
  setSharedRefreshToken(token: string | null): void;
  writeAppGroupValue(key: string, value: string | null): void;
  readAppGroupValue(key: string): string | null;
  takePendingIntentAction(): Record<string, string> | null;
  startLiveVoice(
    wsUrl: string,
    idToken: string,
    voiceName: string,
    systemInstruction: string,
    toolsJson: string,
  ): Promise<void>;
  stopLiveVoice(): void;
  setVoiceMuted(muted: boolean): void;
  sendVoiceToolResponse(callId: string | null, name: string, responseJson: string): void;
  addListener<K extends keyof FridayNativeEvents>(
    eventName: K,
    listener: (event: FridayNativeEvents[K]) => void,
  ): { remove(): void };
}

let cachedModule: FridayNativeModuleSpec | null | undefined;

function getNative(): FridayNativeModuleSpec | null {
  if (cachedModule === undefined) {
    cachedModule = requireOptionalNativeModule<FridayNativeModuleSpec>("FridayNative");
  }
  return cachedModule;
}

export function isFridayNativeAvailable(): boolean {
  return getNative() !== null;
}

export function getFridayLaunchArg(key: string): string | null {
  try {
    return getNative()?.getLaunchArg(key) ?? null;
  } catch {
    return null;
  }
}

export function mirrorFridayDebugOverrides(): void {
  try {
    getNative()?.mirrorDebugOverrides();
  } catch {}
}

export function setFridaySharedRefreshToken(token: string | null): void {
  try {
    getNative()?.setSharedRefreshToken(token);
  } catch {}
}

export function writeFridayAppGroupValue(key: string, value: string | null): void {
  try {
    getNative()?.writeAppGroupValue(key, value);
  } catch {}
}

export function readFridayAppGroupValue(key: string): string | null {
  try {
    return getNative()?.readAppGroupValue(key) ?? null;
  } catch {
    return null;
  }
}

export function takePendingFridayIntentAction(): Record<string, string> | null {
  try {
    return getNative()?.takePendingIntentAction() ?? null;
  } catch {
    return null;
  }
}

export async function startNativeLiveVoice(params: {
  readonly wsUrl: string;
  readonly idToken: string;
  readonly voiceName: string;
  readonly systemInstruction: string;
  readonly toolsJson: string;
}): Promise<void> {
  const mod = getNative();
  if (!mod) throw new Error("Voice mode requires an iOS build with FridayNative.");
  await mod.startLiveVoice(
    params.wsUrl,
    params.idToken,
    params.voiceName,
    params.systemInstruction,
    params.toolsJson,
  );
}

export function stopNativeLiveVoice(): void {
  try {
    getNative()?.stopLiveVoice();
  } catch {}
}

export function setNativeVoiceMuted(muted: boolean): void {
  try {
    getNative()?.setVoiceMuted(muted);
  } catch {}
}

export function sendNativeVoiceToolResponse(
  callId: string | null,
  name: string,
  responseJson: string,
): void {
  try {
    getNative()?.sendVoiceToolResponse(callId, name, responseJson);
  } catch {}
}

export function addFridayVoiceListener<K extends keyof FridayNativeEvents>(
  eventName: K,
  listener: (event: FridayNativeEvents[K]) => void,
): { remove(): void } {
  const mod = getNative();
  if (!mod) return { remove: () => {} };
  return mod.addListener(eventName, listener);
}
