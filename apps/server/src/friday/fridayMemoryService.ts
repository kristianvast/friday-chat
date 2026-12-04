// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { atomicWrite, FridayError, hasCode, inside, readText } from "./fridayFiles.ts";
import type { FridayPaths } from "./fridayPaths.ts";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TREE_ENTRIES = 10_000;
const MAX_SEARCH_RESULTS = 100;

type Store = {
  readonly id: string;
  readonly name: string;
  readonly kind: "omo" | "friday";
  readonly root: string;
};

type TreeEntry = { readonly path: string; readonly type: "directory" | "file" };

async function children(path: string) {
  try {
    return await NodeFSP.readdir(path, { withFileTypes: true });
  } catch (error) {
    if (hasCode(error, "ENOENT")) return [];
    throw error;
  }
}

async function directory(path: string) {
  try {
    return (await NodeFSP.lstat(path)).isDirectory();
  } catch (error) {
    if (hasCode(error, "ENOENT")) return false;
    throw error;
  }
}

function isMarkdown(path: string) {
  const ext = NodePath.extname(path).toLowerCase();
  return ext === ".md" || ext === ".markdown";
}

async function guardedFile(root: string, path: string, create: boolean) {
  const parts = path.split("/");
  if (
    !path ||
    path.includes("\0") ||
    path.includes("\\") ||
    NodePath.isAbsolute(path) ||
    parts.some((part) => !part || part === "." || part === ".." || part === ".git") ||
    !isMarkdown(path)
  ) {
    throw new FridayError({
      status: 400,
      detail: "Expected a Markdown path inside the memory store.",
    });
  }
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = NodePath.join(current, part);
    const leaf = index === parts.length - 1;
    try {
      const info = await NodeFSP.lstat(current);
      if (info.isSymbolicLink() || !(leaf ? info.isFile() : info.isDirectory())) {
        throw new FridayError({
          status: 400,
          detail: "Memory paths must not follow symlinks or special files.",
        });
      }
      if (!inside(root, await NodeFSP.realpath(current))) {
        throw new FridayError({ status: 400, detail: "Memory path escapes the store." });
      }
    } catch (error) {
      if (!hasCode(error, "ENOENT")) throw error;
      if (!create || !leaf)
        throw new FridayError({ status: 404, detail: "Memory file or directory not found." });
    }
  }
  return current;
}

async function tree(root: string): Promise<TreeEntry[]> {
  const result: TreeEntry[] = [];
  const visit = async (directory: string, depth: number) => {
    if (depth > 64)
      throw new FridayError({ status: 409, detail: "Memory tree exceeds its maximum depth." });
    const entries = (await children(directory)).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const file = NodePath.join(directory, entry.name);
      const path = NodePath.relative(root, file).split(NodePath.sep).join("/");
      if (entry.isDirectory()) {
        if (!inside(root, await NodeFSP.realpath(file))) continue;
        result.push({ path, type: "directory" });
        await visit(file, depth + 1);
      } else if (entry.isFile() && isMarkdown(entry.name)) {
        result.push({ path, type: "file" });
      }
      if (result.length > MAX_TREE_ENTRIES)
        throw new FridayError({ status: 409, detail: "Memory tree is too large." });
    }
  };
  await visit(root, 0);
  return result;
}

export function createFridayMemoryService(paths: FridayPaths) {
  async function listMemoryStores(): Promise<readonly Store[]> {
    const result: Store[] = [];
    const { omoAgents, friday } = paths.memoryStores;
    if (await directory(omoAgents)) {
      const base = await NodeFSP.realpath(omoAgents);
      for (const agent of await children(base)) {
        if (!agent.isDirectory() || agent.name.startsWith(".")) continue;
        const path = NodePath.join(base, agent.name);
        const repo = NodePath.join(path, "repo");
        const root = await NodeFSP.realpath((await directory(repo)) ? repo : path);
        if (inside(base, root))
          result.push({ id: `omo:${agent.name}`, name: agent.name, kind: "omo", root });
      }
    }
    if (await directory(friday)) {
      result.push({
        id: "friday",
        name: "Friday MemFS",
        kind: "friday",
        root: await NodeFSP.realpath(friday),
      });
    }
    return result.sort((a, b) => a.id.localeCompare(b.id));
  }

  async function storeRoot(id: string) {
    const store = (await listMemoryStores()).find((entry) => entry.id === id);
    if (!store) throw new FridayError({ status: 404, detail: "Memory store not found." });
    return store.root;
  }

  return {
    listMemoryStores,
    async listMemoryTree(storeId: string) {
      return tree(await storeRoot(storeId));
    },
    async readMemoryFile(storeId: string, path: string) {
      const file = await guardedFile(await storeRoot(storeId), path, false);
      return { path, content: await readText(file, MAX_FILE_BYTES) };
    },
    async writeMemoryFile(storeId: string, path: string, content: string) {
      if (Buffer.byteLength(content) > MAX_FILE_BYTES)
        throw new FridayError({ status: 400, detail: "Memory file is too large." });
      const file = await guardedFile(await storeRoot(storeId), path, true);
      await atomicWrite(file, content);
      return { path };
    },
    async searchMemory(storeId: string, query: string) {
      const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
      const firstTerm = terms[0];
      if (!firstTerm || query.length > 512)
        throw new FridayError({ status: 400, detail: "Invalid memory search query." });
      const root = await storeRoot(storeId);
      const hits: { path: string; line: number; snippet: string }[] = [];
      for (const entry of await tree(root)) {
        if (entry.type !== "file") continue;
        const file = await guardedFile(root, entry.path, false);
        if ((await NodeFSP.lstat(file)).size > MAX_FILE_BYTES) continue;
        const content = await readText(file, MAX_FILE_BYTES);
        for (const [index, snippet] of content.split(/\r?\n/).entries()) {
          const lower = snippet.toLowerCase();
          if (!terms.every((term) => lower.includes(term))) continue;
          const start = Math.max(0, lower.indexOf(firstTerm) - 40);
          hits.push({
            path: entry.path,
            line: index + 1,
            snippet: snippet.slice(start, start + 400),
          });
          if (hits.length >= MAX_SEARCH_RESULTS) return hits;
        }
      }
      return hits;
    },
    async getMemoryGitLog(storeId: string) {
      const cwd = await storeRoot(storeId);
      const options = {
        cwd,
        timeout: 5000,
        maxBuffer: 256 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
      };
      try {
        const { stdout } = await exec("git", ["rev-parse", "--show-toplevel"], options);
        if (NodePath.resolve(stdout.trim()) !== cwd) return [];
        const { stdout: log } = await exec(
          "git",
          ["--no-pager", "log", "-20", "-z", "--format=%H%x00%aI%x00%an%x00%s"],
          options,
        );
        const fields = log.split("\0");
        const commits = [];
        for (let index = 0; index + 3 < fields.length; index += 4) {
          const hash = fields[index];
          const date = fields[index + 1];
          const author = fields[index + 2];
          const subject = fields[index + 3];
          if (hash && date && author !== undefined && subject !== undefined)
            commits.push({ hash, date, author, subject });
        }
        return commits;
      } catch (error) {
        if (
          error instanceof Error &&
          "stderr" in error &&
          typeof error.stderr === "string" &&
          /not a git repository|does not have any commits yet/i.test(error.stderr)
        )
          return [];
        throw new FridayError({ status: 500, detail: "Could not read memory history." });
      }
    },
  };
}
