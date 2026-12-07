import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

import { fridayCloudAccount } from "../cloud/fridayCloudAccount";
import { ChatEngine, type ChatEngineSnapshot } from "./chatEngine";
import { createMemoryChatStorage, type ChatStorageAdapter } from "./chatStore";
import type { ChatAccount } from "./chatTypes";
import { installUnpairedAgentDispatchFlush } from "./composerTarget";
import { ContextClient, ContextTools, PreviewClient } from "./contextClient";
import { TurnStream } from "./turnStream";

function createFileChatStorage(): ChatStorageAdapter {
  let dir: Directory;
  try {
    dir = new Directory(Paths.document, "friday-chats");
    if (!dir.exists) dir.create({ intermediates: true });
  } catch {
    return createMemoryChatStorage();
  }
  return {
    readText: (name) => {
      try {
        const file = new File(dir, name);
        return file.exists ? file.textSync() : null;
      } catch {
        return null;
      }
    },
    writeText: (name, content) => {
      try {
        const file = new File(dir, name);
        file.write(content);
      } catch {}
    },
    deleteFile: (name) => {
      try {
        const file = new File(dir, name);
        if (file.exists) file.delete();
      } catch {}
    },
  };
}

export function createFridayChatAccount(): ChatAccount {
  return {
    get gatewayURL() {
      return fridayCloudAccount.gatewayURL;
    },
    get contextURL() {
      return fridayCloudAccount.contextURL;
    },
    getIdToken: () => fridayCloudAccount.getIdToken(),
  };
}

export function fridayChatPersona(): string {
  const date = new Date().toLocaleString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return [
    "You are Friday, the user's assistant, on their iPhone. You share one memory with Friday on their Mac: use your tools to read what they saved, their Today list, what they did on the Mac and their days, and to save new notes.",
    "Look things up before you say you do not know something about them.",
    "When the user sends a photo, PDF, voice note or link worth keeping, save it with friday_remember (kind saved, a short claim title, a collection such as Recipes or Reads, the source, and the file id from its [Saved attachment] line), unless it is only a quick question about a screenshot. To show them something they saved, call show_saved with its file id.",
    "When the user asks you to do something on their Mac (open apps, run commands, check files, or control the screen), call friday_mac_task with one complete instruction so Friday on their Mac handles it.",
    "Answer in the language the user writes in. Be short and direct, and use markdown when it makes the answer easier to read.",
    `It is ${date}.`,
  ].join("\n");
}

let singletonEngine: ChatEngine | null = null;
let singletonContextClient: ContextClient | null = null;

export function getFridayContextClient(): ContextClient {
  return (singletonContextClient ??= new ContextClient(createFridayChatAccount()));
}

export function getFridayChatEngine(): ChatEngine {
  if (!singletonEngine) {
    const account = createFridayChatAccount();
    const context = getFridayContextClient();
    singletonEngine = new ChatEngine({
      storage: createFileChatStorage(),
      turns: new TurnStream(account),
      tools: new ContextTools(context),
      previews: new PreviewClient(account),
      context: () => (fridayCloudAccount.getSnapshot().signedIn ? context : null),
      persona: fridayChatPersona,
    });
    installUnpairedAgentDispatchFlush(singletonEngine);
  }
  return singletonEngine;
}

export function useFridayChat(): ChatEngineSnapshot {
  const engine = getFridayChatEngine();
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot);
}
