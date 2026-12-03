import {
  CustomModelSetting,
  makeBinaryPathSetting,
  makeProviderSettingsSchema,
  TrimmedString,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const OmoSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(true)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("omo").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description:
          "Path to Friday Engine. Use the default to discover a bundled or installed OmO.",
        providerSettingsForm: { placeholder: "omo", clearWhenEmpty: "omit" },
      }),
    ),
    agentFolder: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Agent folder",
        description:
          "Folder with this agent's settings.json, AGENTS.md, extensions and mcp.json. Empty uses OmO's own folder.",
        providerSettingsForm: { placeholder: "~/.omo/agent", clearWhenEmpty: "omit" },
      }),
    ),
    plain: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({
        title: "Plain engine",
        description:
          "Start the engine without OmO's add-ons. Only what the agent folder turns on is loaded.",
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  { order: ["binaryPath", "agentFolder", "plain"] },
);

export type OmoSettings = typeof OmoSettings.Type;
