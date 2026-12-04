// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeUtil from "node:util";

import { FridayError } from "./fridayFiles.ts";
import { startCopilotTerminal } from "./fridayCopilotLogin.ts";
import type { FridayPaths } from "./fridayPaths.ts";

type Snapshot = {
  readonly sessionId: string;
  readonly providerId: string;
  readonly status: "running" | "completed" | "failed" | "cancelled" | "expired";
  readonly url?: string;
  readonly userCode?: string;
  readonly outputTail: string;
};

type Login = {
  snapshot: Snapshot;
  stop?: () => void;
  readonly expiry: AbortSignal;
  readonly onExpiry: () => void;
};

const ALLOWED_OAUTH_HOSTS = new Set([
  "auth.openai.com",
  "chatgpt.com",
  "claude.ai",
  "platform.claude.com",
  "console.anthropic.com",
  "accounts.google.com",
  "www.google.com",
  "github.com",
]);

const SENSITIVE_QUERY_PARAM =
  /^(access_token|refresh_token|id_token|token|key|code|client_secret)$/i;

const USER_CODE_PATTERN =
  /\b(?:user\s+code|device\s+code|one[- ]time\s+code|enter\s+code)[^\r\nA-Z0-9]{0,20}[\r\n\s]*([A-Z0-9]{4,8}-[A-Z0-9]{4,8})\b/i;

const OAUTH_COMMANDS = new Map<string, readonly [string, ...string[]]>([
  ["anthropic-subscription", ["claude", "auth", "login", "--claudeai"]],
  ["chatgpt-subscription", ["codex", "login", "--device-auth"]],
]);

export function createOAuthSessions(paths: FridayPaths) {
  const sessions = new Map<string, Login>();
  const read = (id: string) => {
    const login = sessions.get(id);
    if (!login) throw new FridayError({ status: 404, detail: "OAuth session not found." });
    return login;
  };
  function finish(
    login: Login,
    status: Exclude<Snapshot["status"], "running">,
    outputTail: string,
  ) {
    if (login.snapshot.status !== "running") return;
    login.expiry.removeEventListener("abort", login.onExpiry);
    const { sessionId, providerId } = login.snapshot;
    login.snapshot = { sessionId, providerId, status, outputTail };
    login.stop?.();
  }
  return {
    dispose() {
      for (const login of sessions.values()) finish(login, "cancelled", "Sign-in cancelled.");
      sessions.clear();
    },
    startOAuthLogin(providerId: string): Snapshot {
      const current = [...sessions.values()].find(
        (item) => item.snapshot.status === "running" && item.snapshot.providerId === providerId,
      );
      if (current) return current.snapshot;
      if (sessions.size >= 24) {
        const completed = [...sessions.values()].find((item) => item.snapshot.status !== "running");
        if (!completed)
          throw new FridayError({ status: 409, detail: "Too many active OAuth sessions." });
        sessions.delete(completed.snapshot.sessionId);
      }
      if (providerId === "google")
        throw new FridayError({
          status: 400,
          detail: "This OmO version supports Gemini API-key authentication only.",
        });
      const command = OAUTH_COMMANDS.get(providerId);
      if (!command && providerId !== "github-copilot")
        throw new FridayError({
          status: 400,
          detail: "This provider does not support OAuth login.",
        });
      const sessionId = NodeCrypto.randomUUID();
      const login: Login = {
        snapshot: {
          sessionId,
          providerId,
          status: "running",
          outputTail: "Waiting for login instructions.",
        },
        expiry: AbortSignal.timeout(10 * 60_000),
        onExpiry: () => finish(login, "expired", "Login timed out."),
      };
      login.expiry.addEventListener("abort", login.onExpiry, { once: true });
      sessions.set(sessionId, login);
      let output = "";
      const onData = (chunk: string) => {
        if (login.snapshot.status !== "running") return;
        output = NodeUtil.stripVTControlCharacters(output + chunk).slice(-4096);
        let url: string | undefined;
        for (const [value] of output.matchAll(/https:\/\/[^\s"'<>]+/g)) {
          const parsed = URL.parse(value);
          if (
            !parsed ||
            parsed.username ||
            parsed.password ||
            !ALLOWED_OAUTH_HOSTS.has(parsed.hostname)
          )
            continue;
          let sensitive = false;
          for (const key of parsed.searchParams.keys()) {
            if (SENSITIVE_QUERY_PARAM.test(key)) {
              sensitive = true;
              break;
            }
          }
          if (sensitive) continue;
          parsed.hash = "";
          url = parsed.toString();
        }
        const userCode = USER_CODE_PATTERN.exec(output)?.[1];
        if (url || userCode) {
          login.snapshot = {
            ...login.snapshot,
            ...(url ? { url } : {}),
            ...(userCode ? { userCode } : {}),
            outputTail: "Complete sign-in in your browser.",
          };
        }
      };
      const onExit = (success: boolean) =>
        finish(
          login,
          success ? "completed" : "failed",
          success ? "Sign-in CLI completed." : "Sign-in CLI exited unsuccessfully.",
        );
      if (command) {
        const [binary, ...args] = command;
        const child = NodeChildProcess.spawn(binary, args, {
          cwd: paths.homeDir,
          env: paths.engineEnv,
          stdio: ["ignore", "pipe", "pipe"],
        });
        login.stop = () => {
          child.kill("SIGKILL");
        };
        child.stdout.setEncoding("utf8").on("data", onData);
        child.stderr.setEncoding("utf8").on("data", onData);
        child.once("error", () => finish(login, "failed", "Could not launch the sign-in CLI."));
        child.once("close", (code) => onExit(code === 0));
      } else {
        const active = () => login.snapshot.status === "running";
        void startCopilotTerminal(paths, active, { onData, onExit }).then(
          (stop) => {
            if (active()) login.stop = stop;
            else stop();
          },
          () => finish(login, "failed", "Could not launch the OmO sign-in terminal."),
        );
      }
      return login.snapshot;
    },
    getOAuthSession(id: string) {
      return read(id).snapshot;
    },
    cancelOAuthSession(id: string) {
      const login = read(id);
      finish(login, "cancelled", "Sign-in cancelled.");
      return login.snapshot;
    },
  };
}
