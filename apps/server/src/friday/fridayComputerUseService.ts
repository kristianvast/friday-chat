// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { z } from "zod";

import { FridayError, isFridayError } from "./fridayFiles.ts";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const permission = z.enum([
  "granted",
  "not_granted",
  "not_determined",
  "restricted",
  "unsupported",
  "unknown",
]);
const permissions = z.strictObject({
  screenRecording: permission,
  accessibility: permission,
  microphone: permission,
});
type Permissions = z.infer<typeof permissions>;
const unavailable = (state: "unsupported" | "unknown"): Permissions => ({
  screenRecording: state,
  accessibility: state,
  microphone: state,
});

const preflight = `
ObjC.import('CoreGraphics');
ObjC.import('ApplicationServices');
ObjC.import('AVFoundation');
ObjC.import('Foundation');
ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]);
ObjC.bindFunction('AXIsProcessTrusted', ['bool', []]);
$.NSBundle.bundleWithPath('/System/Library/Frameworks/AVFoundation.framework').load;
const captureDevice = $.NSClassFromString('AVCaptureDevice');
const microphone = ['not_determined', 'restricted', 'not_granted', 'granted'];
JSON.stringify({
  screenRecording: $.CGPreflightScreenCaptureAccess() ? 'granted' : 'not_granted',
  accessibility: $.AXIsProcessTrusted() ? 'granted' : 'not_granted',
  microphone: microphone[captureDevice.authorizationStatusForMediaType($.AVMediaTypeAudio)] || 'unknown'
});
`;

const commandOptions = { timeout: 5000, killSignal: "SIGKILL" as const, maxBuffer: 64 * 1024 };
const secureInputPreflight = `
ObjC.import('Carbon');
ObjC.bindFunction('IsSecureEventInputEnabled', ['bool', []]);
$.IsSecureEventInputEnabled() ? 'enabled' : 'disabled';
`;

async function checkPermissions(): Promise<Permissions> {
  if (HostProcess.Platform.defaultValue() !== "darwin") return unavailable("unsupported");
  try {
    const { stdout } = await exec(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", preflight],
      commandOptions,
    );
    const parsed: unknown = JSON.parse(stdout);
    return permissions.safeParse(parsed).data ?? unavailable("unknown");
  } catch (error) {
    if (error instanceof Error) return unavailable("unknown");
    throw error;
  }
}

async function capturePreview() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "friday-preview-"));
  try {
    const capture = NodePath.join(directory, "capture.png");
    const resized = NodePath.join(directory, "preview.png");
    await exec("/usr/sbin/screencapture", ["-x", "-m", "-t", "png", capture], commandOptions);
    await exec("/usr/bin/sips", ["-Z", "960", capture, "--out", resized], commandOptions);
    if ((await NodeFSP.stat(resized)).size > 4 * 1024 * 1024)
      throw new FridayError({ status: 500, detail: "Preview exceeds its size limit." });
    return `data:image/png;base64,${(await NodeFSP.readFile(resized)).toString("base64")}`;
  } catch (error) {
    if (isFridayError(error)) throw error;
    if (error instanceof Error)
      throw new FridayError({ status: 500, detail: "Could not capture a screen preview." });
    throw error;
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
}

async function checkSecureInput() {
  if (HostProcess.Platform.defaultValue() !== "darwin") return false;
  const { stdout } = await exec(
    "/usr/bin/osascript",
    ["-l", "JavaScript", "-e", secureInputPreflight],
    commandOptions,
  );
  const state = stdout.trim();
  if (state === "enabled") return true;
  if (state === "disabled") return false;
  throw new FridayError({ status: 500, detail: "Could not check secure input." });
}

const safetyGates = z.strictObject({
  confirm2FA: z.boolean(),
  confirmPayment: z.boolean(),
  confirmDestructive: z.boolean(),
  pauseOnSecureInput: z.boolean(),
});
export const safetyGatesPatch = safetyGates.partial();
export const sessionControl = z.strictObject({
  action: z.enum(["start", "pause", "resume", "stop", "capture", "approve", "deny"]),
  goal: z.string().trim().min(1).max(4000).optional(),
  note: z.string().trim().max(1000).optional(),
});

type Gates = z.infer<typeof safetyGates>;
type Control = z.infer<typeof sessionControl>;
type State = "idle" | "running" | "paused" | "waiting_approval";
type Log = {
  readonly action: Control["action"] | "approval_requested";
  readonly at: string;
  readonly note?: string;
};

export function createFridayComputerUseService({
  permissions = checkPermissions,
  capture = capturePreview,
  secureInput = checkSecureInput,
}: {
  readonly permissions?: () => Promise<Permissions>;
  readonly capture?: () => Promise<string>;
  readonly secureInput?: () => Promise<boolean>;
} = {}) {
  let state: State = "idle";
  let goal: string | null = null;
  let pendingApproval: string | null = null;
  let screenshotDataUrl: string | null = null;
  let generation = 0;
  let capturing = false;
  let gates: Gates = {
    confirm2FA: true,
    confirmPayment: true,
    confirmDestructive: true,
    pauseOnSecureInput: true,
  };
  const actionLog: Log[] = [];

  function log(action: Log["action"], note?: string) {
    actionLog.push({
      action,
      at: DateTime.formatIso(Effect.runSync(DateTime.now)),
      ...(note === undefined ? {} : { note }),
    });
    if (actionLog.length > 100) actionLog.shift();
  }

  function requireState(...allowed: readonly State[]) {
    if (!allowed.includes(state))
      throw new FridayError({
        status: 409,
        detail: `Action is not valid while the session is ${state}.`,
      });
  }

  async function getComputerUseStatus() {
    const currentPermissions = await permissions();
    return {
      permissions: currentPermissions,
      safetyGates: gates,
      session: { state, goal, pendingApproval },
      actionLog: [...actionLog],
      screenshotDataUrl,
    };
  }

  return {
    getComputerUseStatus,
    async updateSafetyGates(patch: z.infer<typeof safetyGatesPatch>) {
      const parsed = safetyGatesPatch.safeParse(patch);
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid computer-use safety gates." });
      gates = {
        confirm2FA: parsed.data.confirm2FA ?? gates.confirm2FA,
        confirmPayment: parsed.data.confirmPayment ?? gates.confirmPayment,
        confirmDestructive: parsed.data.confirmDestructive ?? gates.confirmDestructive,
        pauseOnSecureInput: parsed.data.pauseOnSecureInput ?? gates.pauseOnSecureInput,
      };
      return getComputerUseStatus();
    },
    requestApproval(gate: Exclude<keyof Gates, "pauseOnSecureInput">, reason: string) {
      requireState("running");
      if (!gates[gate]) return false;
      state = "waiting_approval";
      pendingApproval = reason.slice(0, 1000);
      log("approval_requested");
      return true;
    },
    async controlSession(input: Control) {
      const parsed = sessionControl.safeParse(input);
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid computer-use session action." });
      const { action, goal: nextGoal, note } = parsed.data;
      switch (action) {
        case "start":
          requireState("idle");
          generation += 1;
          actionLog.length = 0;
          state = "running";
          goal = nextGoal ?? null;
          break;
        case "pause":
          requireState("running");
          state = "paused";
          break;
        case "resume":
          requireState("paused");
          state = "running";
          break;
        case "stop":
          generation += 1;
          state = "idle";
          goal = pendingApproval = screenshotDataUrl = null;
          break;
        case "capture": {
          requireState("running", "paused", "waiting_approval");
          if (capturing)
            throw new FridayError({
              status: 409,
              detail: "A screen capture is already in progress.",
            });
          const current = generation;
          capturing = true;
          try {
            if ((await permissions()).screenRecording !== "granted") {
              throw new FridayError({
                status: 403,
                detail: "Screen Recording permission is not granted.",
              });
            }
            const secureInputEnabled = gates.pauseOnSecureInput && (await secureInput());
            if (generation !== current)
              throw new FridayError({ status: 409, detail: "The session changed before capture." });
            if (secureInputEnabled) {
              if (state === "running") state = "paused";
              screenshotDataUrl = null;
              log("pause", "Secure input is active.");
              throw new FridayError({
                status: 409,
                detail: "Screen capture is paused while secure input is active.",
              });
            }
            const preview = await capture();
            if (generation !== current)
              throw new FridayError({ status: 409, detail: "The session changed during capture." });
            screenshotDataUrl = preview;
          } finally {
            capturing = false;
          }
          break;
        }
        case "approve":
        case "deny":
          requireState("waiting_approval");
          state = action === "approve" ? "running" : "paused";
          pendingApproval = null;
          break;
      }
      log(action, note);
      return getComputerUseStatus();
    },
  };
}
