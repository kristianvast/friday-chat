import { ProviderDriverKind } from "@t3tools/contracts";
import { defineProviderClient } from "@t3tools/provider-core/client";
import { OmoSettings } from "./settings.ts";

export const omoClient = defineProviderClient({
  driverKind: ProviderDriverKind.make("omo"),
  label: "Friday Engine (OmO)",
  settingsSchema: OmoSettings,
  icon: {
    viewBox: "0 0 24 24",
    fill: { light: "#101814", dark: "#B7FFD3" },
    paths: [
      { d: "M7 6a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 1 1-5 0v-7A2.5 2.5 0 0 1 7 6Z" },
      { d: "M17 6a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 1 1-5 0v-7A2.5 2.5 0 0 1 17 6Z" },
    ],
  },
});
