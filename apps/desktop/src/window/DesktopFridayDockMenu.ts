// @effect-diagnostics nodeBuiltinImport:off -- Friday rewrites this file from its own process; a directory watch follows it.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Electron from "electron";

import { makeComponentLogger } from "../app/DesktopObservability.ts";

const MENU_FILE = "friday-menu.json";
const { logError } = makeComponentLogger("friday-dock-menu");

interface FridayMenuItem {
  readonly separator?: boolean;
  readonly id?: string;
  readonly title?: string;
  readonly checked?: boolean;
  readonly enabled?: boolean;
}

function readItems(file: string, report: (error: unknown) => void): readonly FridayMenuItem[] {
  try {
    const items: unknown = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    return Array.isArray(items) ? items : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") report(error);
    return [];
  }
}

function apply(file: string, report: (error: unknown) => void) {
  const template = readItems(file, report).map((item): Electron.MenuItemConstructorOptions =>
    item.separator === true
      ? { type: "separator" }
      : {
          label: item.title ?? "",
          type: "checkbox",
          checked: item.checked === true,
          enabled: item.enabled !== false,
          click: () => {
            void Electron.shell.openExternal(
              `friday://menu?item=${encodeURIComponent(item.id ?? "")}`,
              { activate: false },
            );
          },
        },
  );
  Electron.app.dock?.setMenu(Electron.Menu.buildFromTemplate(template));
}

/** Friday hides its Dock icon while this app runs, so this icon mirrors Friday's menu bar menu. */
export const mirror = Effect.fn("desktop.fridayDockMenu.mirror")(function* (baseDir: string) {
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const file = NodePath.join(baseDir, MENU_FILE);
  const report = (error: unknown) => {
    runFork(logError("reading Friday's menu failed", { file, error }));
  };
  apply(file, report);
  NodeFS.watch(baseDir, (_event, name) => {
    if (name === null || name === MENU_FILE) apply(file, report);
  });
});
