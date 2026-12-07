export const FRIDAY_IMAGE_MODEL = "gemini-3.1-flash-image";

export const FRIDAY_FORMATS_PROMPT =
  'When it helps the answer, you may use a diagram in a ```mermaid block, math as $$...$$ or \\( ... \\), or a chart as a ```chart block holding JSON like {"type":"bar|line|pie","title":"...","x":["..."],"series":[{"name":"...","values":[1,2]}]}. You can search the web, and create_image makes a picture.';

export const CREATE_IMAGE_DECLARATION: Record<string, unknown> = {
  name: "create_image",
  description:
    "Create a picture from a description and show it to the user. Use it when the user asks for an image, drawing, photo, logo or illustration.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: { type: "STRING", description: "A detailed description of the picture" },
    },
    required: ["prompt"],
  },
};

export const ASK_QUESTION_DECLARATION: Record<string, unknown> = {
  name: "ask_question",
  description:
    "Ask the user 1 to 4 concise structured questions with clickable options (single or multi-select) plus free-text answer. Pauses until the user answers.",
  parameters: {
    type: "OBJECT",
    properties: {
      title: { type: "STRING", description: "Optional short heading shown above the questions" },
      questions: {
        type: "ARRAY",
        description: "1 to 4 structured questions to present to the user",
        items: {
          type: "OBJECT",
          properties: {
            id: { type: "STRING", description: "Stable identifier for this question" },
            header: { type: "STRING", description: "Short tab label (1-2 words)" },
            question: { type: "STRING", description: "The question text" },
            multi_select: { type: "BOOLEAN", description: "Allow selecting multiple options" },
            options: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  label: { type: "STRING", description: "Short option label" },
                  description: { type: "STRING", description: "Optional option explanation" },
                },
                required: ["label"],
              },
            },
          },
          required: ["id", "question", "options"],
        },
      },
    },
    required: ["questions"],
  },
};

export const SHOW_SAVED_DECLARATION: Record<string, unknown> = {
  name: "show_saved",
  description:
    "Show the user a photo, PDF, voice note or other file they saved. Pass the file id from a saved note that friday_recall returned; it appears under your reply and opens when tapped.",
  parameters: {
    type: "OBJECT",
    properties: {
      file: { type: "STRING", description: "The saved note's file id, file:<64 hex>" },
      name: { type: "STRING", description: "A short name to show on it, such as the note's title" },
    },
    required: ["file"],
  },
};

export const FRIDAY_MAC_TASK_DECLARATION: Record<string, unknown> = {
  name: "friday_mac_task",
  description:
    "Hand Friday on the user's Mac something to do there: open, find, type or run something. The Mac asks the user to approve it unless they allowed automatic runs, and the result shows up as a chat. Use it only when the user wants something done on the Mac.",
  parameters: {
    type: "OBJECT",
    properties: {
      text: {
        type: "STRING",
        description: "What the Mac should do, as one complete instruction",
      },
    },
    required: ["text"],
  },
};

export const FRIDAY_AGENT_REPLY_DECLARATION: Record<string, unknown> = {
  name: "friday_agent_reply",
  description:
    "Send the user's answer or follow-up instruction back to a waiting coding agent session on the Mac.",
  parameters: {
    type: "OBJECT",
    properties: {
      event_id: { type: "STRING", description: "The agent event id to reply to" },
      text: { type: "STRING", description: "Free-text answer or follow-up instruction" },
      answers_json: {
        type: "STRING",
        description:
          "Optional JSON object mapping question id to {selected: string[], text: string}",
      },
    },
    required: ["event_id"],
  },
};

export const FRIDAY_TOOL_REPLIES = {
  imageFailed: "Image failed",
  noImage: "No image came back. Tell the user and offer to try again.",
  imagesCreated: (count: number) =>
    `Created ${count} image(s); the user sees them under your reply.`,
  noQuestions: "No valid questions were provided.",
  savedShown: "The user sees it under your reply.",
  savedAttachment: (mime: string, id: string) => `[Saved attachment ${mime}, file=${id}]`,
  savedMissing:
    "That is not a saved file id. Use the file id from a saved note that friday_recall returned.",
  macTaskSent:
    "Sent to the Mac. It runs once the user approves it there, unless they allowed automatic runs.",
  missingEventId: "Missing event_id",
  agentReplySent: "Sent your reply to the agent session on your Mac.",
  toolFailed: "Tool failed",
} as const;
