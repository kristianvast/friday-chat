// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  canAutoInstallOmo,
  detectOmoAssets,
  ensureOmoBinaryInstalled,
  OmoInstallError,
  parseExpectedSha256,
  type OmoInstallProgress,
} from "./installer.ts";

function sha256Hex(payload: Buffer): string {
  return NodeCrypto.createHash("sha256").update(payload).digest("hex");
}

async function startFixtureMirror(routes: Readonly<Record<string, Buffer | string>>) {
  let requests = 0;
  const server = NodeHttp.createServer((req, res) => {
    requests += 1;
    const key = req.url ?? "/";
    const payload = routes[key];
    if (payload === undefined) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const buf = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
    res.writeHead(200, { "content-length": String(buf.length) });
    res.end(buf);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected TCP address");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requestCount: () => requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("omo auto-installer", () => {
  it("enables auto-install only on Linux and Windows", () => {
    expect(canAutoInstallOmo("linux")).toBe(true);
    expect(canAutoInstallOmo("win32")).toBe(true);
    expect(canAutoInstallOmo("darwin")).toBe(false);
  });

  it("parses SHA256SUMS entries with or without binary star prefix", () => {
    const hash = "a".repeat(64);
    expect(parseExpectedSha256(`${hash}  omo-linux-x64\n`, "omo-linux-x64")).toBe(hash);
    expect(parseExpectedSha256(`${hash} *omo-windows-x64.exe\n`, "omo-windows-x64.exe")).toBe(hash);
    expect(parseExpectedSha256(`${hash}  other\n`, "omo-linux-x64")).toBeUndefined();
  });

  it("downloads, verifies SHA-256, writes install.json receipt, and deduplicates concurrent installs", async () => {
    const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-installer-ok-"));
    const script = Buffer.from("#!/bin/sh\necho omo 5.1.101\n", "utf8");
    const digest = sha256Hex(script);
    const [asset] = detectOmoAssets({ platform: "linux", arch: "arm64", isMusl: () => false });
    const mirror = await startFixtureMirror({
      "/channels/latest": "5.1.101\n",
      "/v/5.1.101/SHA256SUMS": `${digest}  ${asset}\n`,
      [`/v/5.1.101/${asset}`]: script,
    });
    try {
      const progress: OmoInstallProgress[] = [];
      const env = { OMO_INSTALL_BASE_URL: mirror.baseUrl, PATH: "" };
      const repoRoot = NodePath.join(homeDir, "empty-repo");
      const [first, second] = await Promise.all([
        ensureOmoBinaryInstalled({
          homeDir,
          repoRoot,
          env,
          platform: "linux",
          arch: "arm64",
          verify: async () => {},
          onProgress: (p) => progress.push(p),
        }),
        ensureOmoBinaryInstalled({
          homeDir,
          repoRoot,
          env,
          platform: "linux",
          arch: "arm64",
          verify: async () => {},
        }),
      ]);
      const expectedBin = NodePath.join(homeDir, ".local", "bin", "omo");
      expect(first.binaryPath).toBe(expectedBin);
      expect(second.binaryPath).toBe(expectedBin);
      expect(first.installedNow).toBe(true);
      expect(NodeFS.existsSync(expectedBin)).toBe(true);
      expect(mirror.requestCount()).toBe(3);
      expect(progress.some((p) => p.phase === "downloading")).toBe(true);
      const receipt = JSON.parse(
        await NodeFSP.readFile(NodePath.join(homeDir, ".omo", "install.json"), "utf8"),
      );
      expect(receipt.version).toBe("5.1.101");
      expect(receipt.binPath).toBe(expectedBin);
      expect(receipt.asset).toBe(asset);
    } finally {
      await mirror.close();
      await NodeFSP.rm(homeDir, { recursive: true, force: true });
    }
  });

  it("refuses installation when the downloaded binary fails SHA-256 verification", async () => {
    const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "omo-installer-bad-"));
    const [asset] = detectOmoAssets({ platform: "win32", arch: "x64" });
    const mirror = await startFixtureMirror({
      "/channels/latest": "5.1.101\n",
      "/v/5.1.101/SHA256SUMS": `${"0".repeat(64)}  ${asset}\n`,
      [`/v/5.1.101/${asset}`]: Buffer.from("corrupt payload", "utf8"),
    });
    try {
      await expect(
        ensureOmoBinaryInstalled({
          homeDir,
          repoRoot: NodePath.join(homeDir, "empty-repo"),
          env: { OMO_INSTALL_BASE_URL: mirror.baseUrl, PATH: "" },
          platform: "win32",
          arch: "x64",
          verify: async () => {},
        }),
      ).rejects.toThrow(OmoInstallError);
      expect(NodeFS.existsSync(NodePath.join(homeDir, ".local", "bin", "omo.exe"))).toBe(false);
    } finally {
      await mirror.close();
      await NodeFSP.rm(homeDir, { recursive: true, force: true });
    }
  });
});
