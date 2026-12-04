// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import type { ModelSelection } from "@t3tools/contracts";
import { plainEngineArgs } from "../binary.ts";

const EPHEMERAL_UI_METHODS = new Set(["confirm", "input", "select", "editor", "question"]);

export const OMO_SESSION_LOCKED_EXIT_CODE = 76;

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value));
}

export function string(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function sessionOwnerAgentDir(sessionFile: string): string | undefined {
  const marker = `${NodePath.sep}sessions${NodePath.sep}`;
  const index = sessionFile.lastIndexOf(marker);
  return index > 0 ? sessionFile.slice(0, index) : undefined;
}

function daemonHoldsTerminalSession(
  binary: string,
  env: NodeJS.ProcessEnv,
  sessionFile: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      binary,
      ["daemon", "status", "--json"],
      { env, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return resolve(false);
        try {
          const status = record(JSON.parse(stdout.slice(stdout.indexOf("{"))));
          resolve(
            Array.isArray(status.endpoints) &&
              status.endpoints.some((raw) => {
                const endpoint = record(raw);
                return (
                  endpoint.endpoint_kind === "tui" &&
                  endpoint.alive !== false &&
                  record(record(endpoint.owner).session).path === sessionFile
                );
              }),
          );
        } catch {
          resolve(false);
        }
      },
    );
  });
}

export async function terminalHoldsSession(
  binary: string,
  env: NodeJS.ProcessEnv,
  sessionFile: string,
): Promise<boolean> {
  const currentDir = env["OMO_CODING_AGENT_DIR"]?.trim() || undefined;
  const ownerDir = sessionOwnerAgentDir(sessionFile);
  const dirs = Array.from(new Set([currentDir, ownerDir, undefined]));
  const checks = await Promise.all(
    dirs.map((dir) => {
      if (dir === currentDir) return daemonHoldsTerminalSession(binary, env, sessionFile);
      const nextEnv = { ...env };
      if (dir === undefined) delete nextEnv["OMO_CODING_AGENT_DIR"];
      else nextEnv["OMO_CODING_AGENT_DIR"] = dir;
      return daemonHoldsTerminalSession(binary, nextEnv, sessionFile);
    }),
  );
  return checks.some(Boolean);
}

type Pending = {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
};

export function connectOmo(input: {
  readonly binary: string;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly preset?: string;
  readonly extension?: string;
  readonly sessionFile?: string;
  readonly ephemeral?: boolean;
  readonly maxOutputBytes?: number;
  readonly tools?: boolean;
  readonly onEvent: (event: Record<string, unknown>) => void;
  readonly onExit: () => void;
}) {
  const child = NodeChildProcess.spawn(
    input.binary,
    [
      "--mode",
      "rpc",
      ...(input.preset ? ["--permission-preset", input.preset] : []),
      ...(input.extension ? ["--extension", input.extension] : []),
      ...(input.tools === false ? ["--no-tools", "--no-extensions"] : plainEngineArgs(input.env)),
      ...(input.ephemeral ? ["--no-session"] : []),
      ...(input.sessionFile ? ["--session", input.sessionFile] : []),
    ],
    { cwd: input.cwd, env: input.env, stdio: ["pipe", "pipe", "ignore"] },
  );
  let closed = false;
  let exitCode: number | null = null;
  const pending = new Map<string, Pending>();
  const lines = NodeReadline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const exited = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("close", () => resolve());
    child.once("error", () => resolve());
  });

  function kill() {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }

  function close() {
    if (closed) return;
    closed = true;
    lines.close();
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    for (const waiter of pending.values()) waiter.reject(new Error("OmO RPC process closed."));
    pending.clear();
    input.onExit();
  }

  child.on("error", close);
  child.on("exit", (code) => {
    if (code !== null) exitCode = code;
  });
  child.on("close", (code) => {
    if (code !== null) exitCode = code;
    close();
  });
  child.stdin.on("error", close);
  if (input.maxOutputBytes !== undefined) {
    let remaining = input.maxOutputBytes;
    child.stdout.prependListener("data", (chunk: Buffer) => {
      remaining -= chunk.length;
      if (remaining < 0) close();
    });
  }
  lines.on("line", (line) => {
    if (line.length > 8 * 1024 * 1024) return close();
    if (!line.startsWith("{")) return;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch (error) {
      if (error instanceof SyntaxError) return;
      throw error;
    }
    const event = record(json);
    const id = string(event["id"]);
    if (event["type"] === "response" && id) {
      const waiter = pending.get(id);
      if (!waiter) return;
      if (event["success"] === true) waiter.resolve(event["data"]);
      else waiter.reject(new Error(string(event["error"]) ?? "OmO rejected the RPC command."));
      return;
    }
    if (
      input.ephemeral &&
      event["type"] === "extension_ui_request" &&
      id &&
      typeof event["method"] === "string" &&
      EPHEMERAL_UI_METHODS.has(event["method"])
    ) {
      child.stdin.write(
        `${JSON.stringify({ type: "extension_ui_response", id, cancelled: true })}\n`,
      );
    }
    input.onEvent(event);
  });

  return {
    close,
    kill,
    exited,
    exitCode: () => exitCode,
    respond(id: string, fields: Record<string, unknown>) {
      if (closed) throw new Error("OmO RPC process is not running.");
      child.stdin.write(`${JSON.stringify({ ...fields, type: "extension_ui_response", id })}\n`);
    },
    request(
      command: Record<string, unknown>,
      signal?: AbortSignal,
      timeoutMs = 15_000,
    ): Promise<unknown> {
      if (closed) return Promise.reject(new Error("OmO RPC process is not running."));
      const timeout = AbortSignal.timeout(timeoutMs);
      const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
      return new Promise((resolve, reject) => {
        stop.throwIfAborted();
        const id = NodeCrypto.randomUUID();
        const abort = () =>
          complete(reject, new Error("OmO RPC request timed out or was cancelled."));
        const complete = <A>(done: (value: A) => void, value: A) => {
          stop.removeEventListener("abort", abort);
          pending.delete(id);
          done(value);
        };
        stop.addEventListener("abort", abort, { once: true });
        pending.set(id, {
          resolve: (result) => complete(resolve, result),
          reject: (error) => complete(reject, error),
        });
        child.stdin.write(`${JSON.stringify({ ...command, id })}\n`);
      });
    },
  };
}

export async function selectModel(
  rpc: ReturnType<typeof connectOmo>,
  slug: string,
  signal?: AbortSignal,
) {
  const separator = slug.indexOf("/");
  if (separator <= 0 || separator === slug.length - 1) return;
  await rpc.request(
    { type: "set_model", provider: slug.slice(0, separator), modelId: slug.slice(separator + 1) },
    signal,
  );
}

export async function applySelection(
  rpc: ReturnType<typeof connectOmo>,
  selection: ModelSelection,
  signal?: AbortSignal,
) {
  await selectModel(rpc, selection.model, signal);
  const options = Array.isArray(selection.options) ? selection.options : [];
  for (const { id, value } of options) {
    if (id === "thinking" && typeof value === "string") {
      await rpc
        .request({ type: "set_thinking_level", level: value }, signal)
        .catch(() => undefined);
    }
    if (id === "serviceTier" && selection.model.startsWith("chatgpt-subscription/")) {
      await rpc
        .request({ type: "set_fast_mode", enabled: value === "priority" }, signal)
        .catch(() => undefined);
    }
  }
}
