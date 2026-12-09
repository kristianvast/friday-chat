// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import type { ModelSelection } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { plainEngineArgs } from "../binary.ts";

const EPHEMERAL_UI_METHODS = new Set(["confirm", "input", "select", "editor", "question"]);
const MAX_STDERR_TAIL_CHARS = 8 * 1024;
const MAX_REASON_STDERR_CHARS = 400;

export const OMO_SESSION_LOCKED_EXIT_CODE = 76;

// OmO may still carry out a request that timed out; a caller that must not act twice checks for this.
export class OmoRpcTimeoutError extends Schema.TaggedError<OmoRpcTimeoutError>()(
  "OmoRpcTimeoutError",
  { message: Schema.String },
) {}

export type OmoRpcExitInfo = {
  readonly expected: boolean;
  readonly reason: string;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
};

export type OmoRpcProtocolError = {
  readonly lineLength: number;
  readonly preview: string;
  readonly error: string;
};

function summarizeStderr(stderr: string): string | undefined {
  const collapsed = stderr.replace(/\s+/g, " ").trim();
  if (!collapsed) return undefined;
  return collapsed.length > MAX_REASON_STDERR_CHARS
    ? `...${collapsed.slice(-MAX_REASON_STDERR_CHARS)}`
    : collapsed;
}

function formatExitReason(input: {
  readonly cause?: string | undefined;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
}): string {
  const base =
    input.cause ??
    (input.signal
      ? `OmO RPC process exited (signal ${input.signal}).`
      : input.exitCode !== null
        ? `OmO RPC process exited (code ${input.exitCode}).`
        : "OmO RPC process exited.");
  const excerpt = summarizeStderr(input.stderr);
  return excerpt && !base.includes(excerpt) ? `${base} stderr: ${excerpt}` : base;
}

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
  readonly onExit: (info: OmoRpcExitInfo) => void;
  readonly onProtocolError?: (detail: OmoRpcProtocolError) => void;
}) {
  const child = NodeChildProcess.spawn(
    input.binary,
    [
      "--mode",
      "rpc",
      ...(input.preset ? ["--permission-preset", input.preset] : []),
      ...(input.extension ? ["--extension", input.extension] : []),
      ...(input.tools === false
        ? ["--no-tools", "--no-extensions"]
        : plainEngineArgs(input.env, input.cwd)),
      ...(input.ephemeral ? ["--no-session"] : []),
      ...(input.sessionFile ? ["--session", input.sessionFile] : []),
    ],
    { cwd: input.cwd, env: input.env, stdio: ["pipe", "pipe", "pipe"] },
  );
  let closed = false;
  let exitCode: number | null = null;
  let signal: NodeJS.Signals | null = null;
  let stderrTail = "";
  const pending = new Map<string, Pending>();
  const lineChunks: Buffer[] = [];
  const exited = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("close", () => resolve());
    child.once("error", () => resolve());
  });

  child.stderr.on("data", (chunk: Buffer) => {
    stderrTail += chunk.toString("utf8");
    if (stderrTail.length > MAX_STDERR_TAIL_CHARS) {
      stderrTail = stderrTail.slice(-MAX_STDERR_TAIL_CHARS);
    }
  });

  function kill() {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }

  function closeWith(expected: boolean, cause?: string) {
    if (closed) return;
    closed = true;
    lineChunks.length = 0;
    child.stdout.removeAllListeners("data");
    child.stdout.removeAllListeners("end");
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const stderr = stderrTail.trim();
    const reason = expected
      ? "OmO RPC process closed."
      : formatExitReason({ cause, exitCode, signal, stderr });
    for (const waiter of pending.values()) waiter.reject(new Error(reason));
    pending.clear();
    input.onExit({ expected, reason, exitCode, signal, stderr });
  }

  function close() {
    closeWith(true);
  }

  function handleLineBuffer(raw: Buffer) {
    const trimmed = raw.length > 0 && raw[raw.length - 1] === 0x0d ? raw.subarray(0, -1) : raw;
    if (trimmed.length === 0 || trimmed[0] !== 0x7b) return;
    const line = trimmed.toString("utf8");
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch (error) {
      if (error instanceof SyntaxError) {
        input.onProtocolError?.({
          lineLength: line.length,
          preview: line.slice(0, 200),
          error: error.message,
        });
        return;
      }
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
  }

  child.on("error", (error) => closeWith(false, `OmO RPC process error: ${error.message}`));
  child.on("exit", (code, sig) => {
    if (code !== null) exitCode = code;
    if (sig !== null) signal = sig;
  });
  child.on("close", (code, sig) => {
    if (code !== null) exitCode = code;
    if (sig !== null) signal = sig;
    closeWith(false);
  });
  child.stdin.on("error", (error) => closeWith(false, `OmO RPC stdin error: ${error.message}`));

  let remainingOutputBytes = input.maxOutputBytes;
  child.stdout.on("data", (chunk: Buffer) => {
    if (closed) return;
    if (remainingOutputBytes !== undefined) {
      remainingOutputBytes -= chunk.length;
      if (remainingOutputBytes < 0) {
        closeWith(false, `OmO RPC stdout exceeded maxOutputBytes (${input.maxOutputBytes} bytes).`);
        return;
      }
    }
    let start = 0;
    while (start < chunk.length) {
      if (closed) break;
      const newline = chunk.indexOf(0x0a, start);
      if (newline === -1) {
        lineChunks.push(start === 0 ? chunk : chunk.subarray(start));
        break;
      }
      const piece = chunk.subarray(start, newline);
      if (lineChunks.length === 0) {
        handleLineBuffer(piece);
      } else {
        lineChunks.push(piece);
        const full = Buffer.concat(lineChunks);
        lineChunks.length = 0;
        handleLineBuffer(full);
      }
      start = newline + 1;
    }
  });
  child.stdout.on("end", () => {
    if (closed || lineChunks.length === 0) return;
    const full = Buffer.concat(lineChunks);
    lineChunks.length = 0;
    handleLineBuffer(full);
  });

  return {
    close,
    kill,
    exited,
    exitCode: () => exitCode,
    stderr: () => stderrTail.trim(),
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
      const commandType = string(command["type"]) ?? "unknown";
      return new Promise((resolve, reject) => {
        stop.throwIfAborted();
        const id = NodeCrypto.randomUUID();
        const abort = () => {
          const message = `OmO RPC request "${commandType}" timed out after ${timeoutMs}ms or was cancelled.`;
          complete(
            reject,
            timeout.aborted ? new OmoRpcTimeoutError({ message }) : new Error(message),
          );
        };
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

export type SelectionState = {
  readonly model?: string | undefined;
  readonly thinking?: string | undefined;
  readonly fastMode?: boolean | undefined;
};

export async function supportsSessionModelScope(
  rpc: ReturnType<typeof connectOmo>,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const info = record(await rpc.request({ type: "get_protocol_info" }, signal, 5_000));
    return Array.isArray(info.capabilities) && info.capabilities.includes("session_model_scope");
  } catch {
    return false;
  }
}

export async function selectModel(
  rpc: ReturnType<typeof connectOmo>,
  slug: string,
  signal?: AbortSignal,
  options?: { readonly sessionScope?: boolean },
) {
  const separator = slug.indexOf("/");
  if (separator <= 0 || separator === slug.length - 1) return;
  await rpc.request(
    {
      type: "set_model",
      provider: slug.slice(0, separator),
      modelId: slug.slice(separator + 1),
      ...(options?.sessionScope ? { scope: "session" } : {}),
    },
    signal,
  );
}

export async function applySelection(
  rpc: ReturnType<typeof connectOmo>,
  selection: ModelSelection,
  signal?: AbortSignal,
  options?: {
    readonly sessionScope?: boolean;
    readonly current?: SelectionState;
  },
): Promise<SelectionState> {
  const separator = selection.model.indexOf("/");
  const hasExplicitModel = separator > 0 && separator < selection.model.length - 1;
  const shouldSelectModel = hasExplicitModel && selection.model !== options?.current?.model;
  if (shouldSelectModel) {
    await selectModel(rpc, selection.model, signal, options);
  }
  const selectionOptions = Array.isArray(selection.options) ? selection.options : [];
  let requestedThinking: string | undefined;
  let requestedFastMode: boolean | undefined;
  for (const { id, value } of selectionOptions) {
    if (id === "thinking" && typeof value === "string") {
      requestedThinking = value;
      if (shouldSelectModel || value !== options?.current?.thinking) {
        await rpc
          .request({ type: "set_thinking_level", level: value }, signal)
          .catch(() => undefined);
      }
    }
    if (id === "serviceTier" && selection.model.startsWith("chatgpt-subscription/")) {
      const enabled = value === "priority";
      requestedFastMode = enabled;
      if (shouldSelectModel || enabled !== options?.current?.fastMode) {
        await rpc.request({ type: "set_fast_mode", enabled }, signal).catch(() => undefined);
      }
    }
  }
  return {
    model: hasExplicitModel ? selection.model : options?.current?.model,
    thinking: requestedThinking ?? (shouldSelectModel ? undefined : options?.current?.thinking),
    fastMode: requestedFastMode ?? (shouldSelectModel ? undefined : options?.current?.fastMode),
  };
}
