// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { resolveOmoBinary } from "./binary.ts";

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
