import { useLocation, useNavigate } from "@tanstack/react-router";
import { decodeMsg, useGT, useMessages } from "gt-react";
import {
  BlocksIcon,
  BrainIcon,
  MonitorIcon,
  RefreshCwIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
} from "lucide-react";

import { fridayApi } from "../lib/fridayApi";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";
import { toastManager } from "./ui/toast";
import {
  settingsForThisPlatform,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
} from "./settings/settingsSearch";
import { useAvailableSettingsSearchItems } from "./settings/useAvailableSettingsSearchItems";

const NO_SETTINGS_ITEMS: ReadonlyArray<CommandPaletteActionItem> = [];

/**
 * Every setting as a palette row, so settings get the palette's word starts and typo
 * tolerance. Its own hook so the compiler keeps the rows across keystrokes. Only a search
 * lists settings, so opening the palette does not translate them.
 */
export function useCommandPaletteSettingsItems(
  searching: boolean,
): ReadonlyArray<CommandPaletteActionItem> {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const availableSettingsSearchItems = useAvailableSettingsSearchItems();
  if (!searching) return NO_SETTINGS_ITEMS;

  const fridayItems: ReadonlyArray<CommandPaletteActionItem> = [
    {
      kind: "action",
      value: "friday:models",
      title: gt("Friday: Models & providers"),
      description: gt("Configure providers, API keys, OAuth, and model routing profiles"),
      searchTerms: ["friday", "models", "byok", "api key", "oauth", "model pad", "profiles"],
      icon: <SlidersHorizontalIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({
          to: "/settings/models",
          replace: pathname === "/settings/models",
          hashScrollIntoView: false,
        });
      },
    },
    {
      kind: "action",
      value: "friday:tools",
      title: gt("Friday: Add-ons"),
      description: gt("Enable or disable add-ons, Pi packages, skills, and MCP servers"),
      searchTerms: [
        "friday",
        "add-ons",
        "addons",
        "plugins",
        "packages",
        "tools",
        "mcp",
        "skills",
        "extensions",
      ],
      icon: <BlocksIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({
          to: "/settings/tools",
          replace: pathname === "/settings/tools",
          hashScrollIntoView: false,
        });
      },
    },
    {
      kind: "action",
      value: "friday:memory",
      title: gt("Friday: Memory Workspace"),
      description: gt("Browse, search, and edit Friday and OmO memory files"),
      searchTerms: ["friday", "memory", "notes", "memfs", "history", "workspace"],
      icon: <BrainIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({
          to: "/settings/memory",
          replace: pathname === "/settings/memory",
          hashScrollIntoView: false,
        });
      },
    },
    {
      kind: "action",
      value: "friday:computer-use",
      title: gt("Friday: Computer Use"),
      description: gt("Manage desktop automation sessions, permissions, and safety gates"),
      searchTerms: ["friday", "computer use", "desktop", "automation", "screen", "approval"],
      icon: <MonitorIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({
          to: "/settings/runtime",
          replace: pathname === "/settings/runtime",
          hashScrollIntoView: false,
        });
      },
    },
    {
      kind: "action",
      value: "friday:sync-engine",
      title: gt("Friday: Sync Engine from Upstream"),
      description: gt("Pull upstream engine definitions and refresh the local Friday runtime"),
      searchTerms: ["friday", "sync", "engine", "upstream", "update", "omo"],
      icon: <RefreshCwIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        const toastId = toastManager.add({
          type: "loading",
          title: gt("Syncing Friday Engine from upstream..."),
        });
        try {
          const status = await fridayApi.syncEngine(true);
          toastManager.close(toastId);
          toastManager.add({
            type: "success",
            title: gt("Friday Engine synced from upstream"),
            description: status.version
              ? gt("Version {version} ready.", { version: status.version })
              : undefined,
          });
        } catch (error) {
          toastManager.close(toastId);
          const detail =
            error instanceof Error && error.message.trim().length > 0
              ? error.message
              : gt("Could not sync Friday Engine.");
          toastManager.add({
            type: "error",
            title: gt("Engine sync failed"),
            description: detail,
          });
        }
      },
    },
  ];

  const settingItems: ReadonlyArray<CommandPaletteActionItem> = settingsForThisPlatform(
    availableSettingsSearchItems,
  ).map((item) => ({
    kind: "action",
    value: `setting:${item.id}`,
    // Matches the English and the displayed language, like the settings search.
    searchTerms: [
      item.title,
      SETTINGS_SECTION_LABELS[item.to],
      SETTINGS_NAV_LABELS[item.to],
      ...(item.searchTerms ?? []),
    ].flatMap((term) => [messages(term), decodeMsg(term)]),
    title: messages(item.title),
    description: gt("Settings · {section}", {
      section: messages(SETTINGS_SECTION_LABELS[item.to]),
    }),
    ...(item.secondary ? { secondary: true } : {}),
    icon: <SettingsIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      await navigate({
        to: item.to,
        hash: item.targetId ?? item.id,
        replace: pathname === item.to,
        hashScrollIntoView: false,
      });
    },
  }));

  return [...fridayItems, ...settingItems];
}
