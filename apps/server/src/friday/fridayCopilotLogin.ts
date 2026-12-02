import * as NodeModule from "node:module";
import * as NodeUtil from "node:util";

import type { FridayPaths } from "./fridayPaths.ts";

const require = NodeModule.createRequire(import.meta.url);

export async function startCopilotTerminal(
  paths: FridayPaths,
  active: () => boolean,
  callbacks: {
    readonly onData: (data: string) => void;
    readonly onExit: (success: boolean) => void;
  },
) {
  const { spawn } = await Promise.resolve().then((): typeof import("node-pty") =>
    require("node-pty"),
  );
  if (!active()) return () => undefined;
  const terminal = spawn(paths.engineBinary(), ["--no-session"], {
    cwd: paths.homeDir,
    env: paths.engineEnv,
    name: "xterm-256color",
    cols: 120,
    rows: 35,
  });
  let phase: "startup" | "select" | "login" = "startup";
  let tail = "";
  const exitSubscription = terminal.onExit(({ exitCode }) =>
    callbacks.onExit(exitCode === 0 && phase === "login"),
  );
  const subscription = terminal.onData((data) => {
    if (!active()) return;
    tail = NodeUtil.stripVTControlCharacters(tail + data).slice(-6000);
    if (phase === "startup" && /❯/.test(tail)) {
      phase = "select";
      tail = "";
      terminal.write("/login github-copilot\r");
    } else if (
      phase === "select" &&
      /Select authentication method for GitHub Copilot:[\s\S]*?→ Sign in with an account/.test(tail)
    ) {
      phase = "login";
      tail = "";
      terminal.write("\r");
    } else if (phase === "login") {
      callbacks.onData(data);
      if (
        /(?:successfully (?:logged|signed) in|(?:logged|signed) in to GitHub Copilot|GitHub Copilot.{0,30}(?:login|sign.in) successful)/i.test(
          tail,
        )
      ) {
        callbacks.onExit(true);
      }
    }
  });
  return () => {
    subscription.dispose();
    exitSubscription.dispose();
    terminal.kill();
  };
}
