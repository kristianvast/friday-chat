// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { hasCode, isFridayError, isObject, readJson } from "./fridayFiles.ts";

export const NPM_PACKAGE_PATTERN = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
export const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;

export interface InstalledPiPackage {
  readonly source: string;
  readonly kind: "npm" | "git" | "local";
  readonly name: string;
  readonly version: string | null;
  readonly description: string | null;
  readonly installedOnDisk: boolean;
  readonly resources: readonly string[];
}

export interface PiPackageSearchItem {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly publisher: string | null;
  readonly date: string | null;
  readonly npmUrl: string | null;
  readonly repositoryUrl: string | null;
  readonly installed: boolean;
}

export interface PiPackageSearchResult {
  readonly total: number;
  readonly packages: readonly PiPackageSearchItem[];
}

export function sourceOf(entry: unknown): string | null {
  if (typeof entry === "string" && entry.trim().length > 0) return entry.trim();
  if (isObject(entry) && typeof entry["source"] === "string" && entry["source"].trim().length > 0)
    return entry["source"].trim();
  return null;
}

export function parseNpmSource(
  source: string,
): { readonly name: string; readonly version: string | null } | null {
  if (!source.startsWith("npm:")) return null;
  const spec = source.slice(4).trim();
  const splitAt = spec.startsWith("@") ? spec.indexOf("@", 1) : spec.indexOf("@");
  const name = splitAt === -1 ? spec : spec.slice(0, splitAt);
  const version = splitAt === -1 ? null : spec.slice(splitAt + 1) || null;
  return NPM_PACKAGE_PATTERN.test(name) ? { name, version } : null;
}

export function packageKind(source: string): "npm" | "git" | "local" {
  if (source.startsWith("npm:")) return "npm";
  if (source.startsWith("git:") || /^https?:\/\//.test(source) || source.startsWith("ssh://"))
    return "git";
  return "local";
}

export function safeHttpUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const parsed = URL.parse(raw);
  return parsed && (parsed.protocol === "https:" || parsed.protocol === "http:")
    ? parsed.href
    : null;
}

export async function inspectNpmPackageDir(npmDir: string, pkgName: string) {
  const pkgRoot = NodePath.join(npmDir, "node_modules", ...pkgName.split("/"));
  let manifest: Record<string, unknown>;
  try {
    manifest = await readJson(NodePath.join(pkgRoot, "package.json"));
  } catch (error) {
    if (isFridayError(error))
      return {
        version: null,
        description: null,
        installedOnDisk: false,
        resources: [] as string[],
      };
    throw error;
  }
  if (Object.keys(manifest).length === 0)
    return { version: null, description: null, installedOnDisk: false, resources: [] as string[] };
  const resources: string[] = [];
  const pi = isObject(manifest["pi"]) ? manifest["pi"] : null;
  for (const kind of ["extensions", "skills", "prompts", "themes"] as const) {
    if (pi && Array.isArray(pi[kind]) && pi[kind].length > 0) {
      resources.push(kind);
      continue;
    }
    try {
      if ((await NodeFSP.stat(NodePath.join(pkgRoot, kind))).isDirectory()) resources.push(kind);
    } catch (error) {
      if (!hasCode(error, "ENOENT")) throw error;
    }
  }
  return {
    version: typeof manifest["version"] === "string" ? manifest["version"] : null,
    description: typeof manifest["description"] === "string" ? manifest["description"] : null,
    installedOnDisk: true,
    resources,
  };
}
