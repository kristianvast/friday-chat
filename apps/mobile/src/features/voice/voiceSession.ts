import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";

import { m } from "../../i18n/messages";

import {
  addFridayVoiceListener,
  sendNativeVoiceToolResponse,
  setNativeVoiceMuted,
  startNativeLiveVoice,
  stopNativeLiveVoice,
} from "../../native/fridayNative";
import { fridayCloudAccount } from "../cloud/fridayCloudAccount";
import { createMessage, type ChatMessage } from "../friday-chat/chatTypes";
import { ContextTools } from "../friday-chat/contextClient";
import { getFridayChatEngine, getFridayContextClient } from "../friday-chat/fridayChatRuntime";

export type VoicePhase = "connecting" | "listening" | "speaking" | "ended";

export interface FridayVoiceSnapshot {
  readonly phase: VoicePhase;
  readonly line: string;
  readonly inputLevel: number;
  readonly outputLevel: number;
  readonly muted: boolean;
  readonly error: string | null;
  readonly messages: ReadonlyArray<ChatMessage>;
}

function voiceSystemInstruction(): string {
  const date = new Date().toLocaleString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return [
    "You are Friday, the user's assistant, talking with them by voice on their iPhone. You share one memory with Friday on their Mac: use your tools to read what they saved, their Today list, what they did on the Mac and their days, and to save new notes.",
    "Look things up before you say you do not know something about them.",
    "When the user asks you to do something on their Mac, call friday_mac_task with one complete instruction so Friday on their Mac handles it.",
    "Speak in the language the user speaks. Keep answers short and natural to hear: no markdown, no lists read out.",
    `It is ${date}.`,
  ].join("\n");
}

function liveWebSocketUrl(gatewayURL: string): string {
  const endpoint = `${gatewayURL.replace(/\/+$/, "")}/v1/live`;
  if (endpoint.startsWith("http://")) return `ws://${endpoint.slice(7)}`;
  if (endpoint.startsWith("https://")) return `wss://${endpoint.slice(8)}`;
  return endpoint;
}

export class FridayVoiceController {
  #snapshot: FridayVoiceSnapshot = {
    phase: "connecting",
    line: "",
    inputLevel: 0,
    outputLevel: 0,
    muted: false,
    error: null,
    messages: [],
  };
  #listeners = new Set<() => void>();
  #subs: Array<{ remove(): void }> = [];
  #active = false;
  #recorded = false;
  readonly #tools = new ContextTools(getFridayContextClient());

  getSnapshot = (): FridayVoiceSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #emit(patch: Partial<FridayVoiceSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }

  async start(voiceName = "Aoede"): Promise<void> {
    if (this.#active) return;
    this.#active = true;
    this.#recorded = false;
    this.#emit({
      phase: "connecting",
      line: "",
      inputLevel: 0,
      outputLevel: 0,
      muted: false,
      error: null,
      messages: [],
    });

    this.#subs = [
      addFridayVoiceListener("onVoiceState", (ev) => {
        this.#emit({
          phase: ev.phase,
          line: ev.line,
          inputLevel: ev.inputLevel,
          outputLevel: ev.outputLevel,
          muted: ev.muted,
          error: ev.error ?? null,
        });
      }),
      addFridayVoiceListener("onVoiceTranscript", (ev) => {
        if (!ev.messages || ev.messages.length === 0) return;
        const added = ev.messages.map((m) => createMessage(m.role, m.text));
        this.#emit({ messages: [...this.#snapshot.messages, ...added] });
      }),
      addFridayVoiceListener("onVoiceToolCall", (ev) => {
        void this.#handleToolCall(ev.callId, ev.name, ev.argsJson);
      }),
    ];

    try {
      const [idToken, declarations] = await Promise.all([
        fridayCloudAccount.getIdToken(),
        this.#tools.declarations(),
      ]);
      if (!this.#active) return;
      await startNativeLiveVoice({
        wsUrl: liveWebSocketUrl(fridayCloudAccount.gatewayURL),
        idToken,
        voiceName,
        systemInstruction: voiceSystemInstruction(),
        toolsJson: JSON.stringify(declarations),
      });
    } catch (error) {
      this.#emit({
        phase: "ended",
        error: error instanceof Error ? error.message : m(msg("Could not start voice mode.")),
      });
    }
  }

  async #handleToolCall(callId: string, name: string, argsJson: string): Promise<void> {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(argsJson) as Record<string, unknown>;
    } catch {}
    const result = await this.#tools.run(name, args);
    if (!this.#active) return;
    sendNativeVoiceToolResponse(callId || null, name, JSON.stringify(result));
  }

  toggleMute(): void {
    const next = !this.#snapshot.muted;
    setNativeVoiceMuted(next);
    this.#emit({ muted: next, ...(next ? { inputLevel: 0 } : {}) });
  }

  stop(): void {
    if (!this.#active) return;
    this.#active = false;
    stopNativeLiveVoice();
    for (const sub of this.#subs) sub.remove();
    this.#subs = [];
    if (!this.#recorded && this.#snapshot.messages.length > 0) {
      this.#recorded = true;
      const firstUser = this.#snapshot.messages.find((m) => m.role === "user");
      const title = firstUser ? firstUser.text.slice(0, 60) : "Voice chat";
      void getFridayChatEngine().record(this.#snapshot.messages, title);
    }
    this.#emit({ phase: "ended", inputLevel: 0, outputLevel: 0 });
  }
}

export function useVoiceController(controller: FridayVoiceController): FridayVoiceSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot);
}
