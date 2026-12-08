// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import {
  findInstalledOmoBinary,
  isDefaultOmoBinaryPath,
  isProvisionedOmoBinary,
  resolveOmoBinary,
  resolveOmoUpdateBinary,
} from "./binary.ts";

it("prefers the explicit engine, then the bundled build, then the newest provisioned runtime, then ~/.local/bin", async () => {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-binary-test-"));
  try {
    const repoRoot = NodePath.join(homeDir, "repo");
    const candidate = async (relative: string, modified: number, mode = 0o700) => {
      const target = NodePath.join(homeDir, relative);
      await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
      await NodeFSP.writeFile(target, "", { mode });
      await NodeFSP.utimes(target, modified, modified);
      return target;
    };
    const runtime = async (version: string, modified: number, mode = 0o700) => {
      const target = await candidate(`.omo/binary-runtime/${version}/omo`, modified, mode);
      await NodeFSP.writeFile(NodePath.join(NodePath.dirname(target), ".provisioned"), "");
      return target;
    };
    const discover = () => resolveOmoBinary({ homeDir, repoRoot, env: {} });
    expect(discover()).toBe("omo");
    const local = await candidate(".local/bin/omo", 1_600_000_000);
    expect(discover()).toBe(local);
    const newest = await runtime("2.0", 1_800_000_000);
    await runtime("1.0", 1_500_000_000);
    await runtime("3.0", 1_900_000_000, 0o600);
    await candidate(".omo/binary-runtime/4.0/omo", 2_000_000_000);
    expect(discover()).toBe(newest);
    const bundled = await candidate("repo/.friday-runtime/omo/bin/friday-omo", 1_400_000_000);
    expect(discover()).toBe(bundled);
    expect(resolveOmoBinary({ homeDir, repoRoot, env: { FRIDAY_OMO_BIN: " custom-omo " } })).toBe(
      "custom-omo",
    );
  } finally {
    await NodeFSP.rm(homeDir, { recursive: true, force: true });
  }
});

it("resolveOmoUpdateBinary skips provisioned binary-runtime copies and prefers install.json binPath or ~/.local/bin/omo", async () => {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-update-bin-test-"));
  try {
    const provisioned = NodePath.join(homeDir, ".omo/binary-runtime/5.1.101/omo");
    await NodeFSP.mkdir(NodePath.dirname(provisioned), { recursive: true });
    await NodeFSP.writeFile(provisioned, "", { mode: 0o700 });
    expect(isProvisionedOmoBinary(provisioned, homeDir)).toBe(true);
    expect(resolveOmoUpdateBinary({ homeDir, env: { FRIDAY_OMO_BIN: provisioned } })).toBe("omo");

    const local = NodePath.join(homeDir, ".local/bin/omo");
    await NodeFSP.mkdir(NodePath.dirname(local), { recursive: true });
    await NodeFSP.writeFile(local, "", { mode: 0o700 });
    expect(resolveOmoUpdateBinary({ homeDir, env: {} })).toBe(local);
    expect(resolveOmoUpdateBinary({ homeDir, env: { FRIDAY_OMO_BIN: provisioned } })).toBe(local);

    const custom = NodePath.join(homeDir, "custom/bin/omo");
    await NodeFSP.mkdir(NodePath.dirname(custom), { recursive: true });
    await NodeFSP.writeFile(custom, "", { mode: 0o700 });
    await NodeFSP.writeFile(
      NodePath.join(homeDir, ".omo/install.json"),
      JSON.stringify({ binPath: custom }),
    );
    expect(resolveOmoUpdateBinary({ homeDir, env: {} })).toBe(custom);
    expect(resolveOmoUpdateBinary({ homeDir, env: { FRIDAY_OMO_BIN: local } })).toBe(local);
  } finally {
    await NodeFSP.rm(homeDir, { recursive: true, force: true });
  }
});

it("resolves Windows omo.exe candidates and reports undefined when no binary is installed", async () => {
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-win-bin-test-"));
  try {
    const repoRoot = NodePath.join(homeDir, "repo");
    const localAppData = NodePath.join(homeDir, "LocalAppData");
    const env = { LOCALAPPDATA: localAppData, PATH: "" };
    expect(isDefaultOmoBinaryPath("omo")).toBe(true);
    expect(isDefaultOmoBinaryPath("omo.exe")).toBe(true);
    expect(isDefaultOmoBinaryPath("/custom/omo")).toBe(false);
    expect(findInstalledOmoBinary({ homeDir, repoRoot, env, platform: "win32" })).toBeUndefined();

    const programsExe = NodePath.join(localAppData, "Programs", "omo", "omo.exe");
    await NodeFSP.mkdir(NodePath.dirname(programsExe), { recursive: true });
    await NodeFSP.writeFile(programsExe, "");
    expect(findInstalledOmoBinary({ homeDir, repoRoot, env, platform: "win32" })).toBe(programsExe);

    const localExe = NodePath.join(homeDir, ".local", "bin", "omo.exe");
    await NodeFSP.mkdir(NodePath.dirname(localExe), { recursive: true });
    await NodeFSP.writeFile(localExe, "");
    expect(resolveOmoBinary({ homeDir, repoRoot, env, platform: "win32" })).toBe(localExe);

    const runtimeExe = NodePath.join(homeDir, ".omo", "binary-runtime", "5.1.101", "omo.exe");
    await NodeFSP.mkdir(NodePath.dirname(runtimeExe), { recursive: true });
    await NodeFSP.writeFile(runtimeExe, "");
    await NodeFSP.writeFile(NodePath.join(NodePath.dirname(runtimeExe), ".provisioned"), "");
    expect(resolveOmoBinary({ homeDir, repoRoot, env, platform: "win32" })).toBe(runtimeExe);
  } finally {
    await NodeFSP.rm(homeDir, { recursive: true, force: true });
  }
});
