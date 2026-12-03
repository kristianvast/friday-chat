// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { z } from "zod";

import { FridayError, hasCode, readJson, updateJson } from "./fridayFiles.ts";
import type { FridayPaths } from "./fridayPaths.ts";
import {
  inspectNpmPackageDir,
  NPM_PACKAGE_PATTERN,
  packageKind,
  parseNpmSource,
  safeHttpUrl,
  sourceOf,
  VERSION_PATTERN,
  type InstalledPiPackage,
  type PiPackageSearchItem,
  type PiPackageSearchResult,
} from "./fridayPiPackageManifest.ts";

export type { InstalledPiPackage, PiPackageSearchItem, PiPackageSearchResult };

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const DEFAULT_NPM_REGISTRY = "https://registry.npmjs.org";

export const piPackageSearchQuery = z.strictObject({
  query: z.string().trim().max(128).optional(),
});
export const piPackageInstallInput = z.strictObject({
  packageName: z.string().trim().min(1).max(214).regex(NPM_PACKAGE_PATTERN),
  version: z.string().trim().regex(VERSION_PATTERN).optional(),
});
export const piPackageRemoveInput = z.strictObject({ source: z.string().trim().min(1).max(512) });

const npmSearchResponseSchema = z.object({
  total: z.number().int().nonnegative().default(0),
  objects: z
    .array(
      z.object({
        package: z.object({
          name: z.string(),
          version: z.string().default(""),
          description: z.string().default(""),
          keywords: z.array(z.string()).default([]),
          date: z.string().optional(),
          publisher: z.object({ username: z.string().optional() }).optional(),
          links: z
            .object({
              npm: z.string().optional(),
              repository: z.string().optional(),
              homepage: z.string().optional(),
            })
            .optional(),
        }),
      }),
    )
    .default([]),
});

export function createFridayPiPackagesService(paths: FridayPaths) {
  const settingsJsoncPath = `${paths.agentSettingsPath}c`;
  let mutating = false;

  async function ensureSettingsWritable() {
    try {
      await NodeFSP.access(settingsJsoncPath);
      throw new FridayError({
        status: 409,
        detail: "Edit agent settings.jsonc directly; it takes precedence over settings.json.",
      });
    } catch (error) {
      if (!hasCode(error, "ENOENT")) throw error;
    }
  }

  async function listInstalled(): Promise<readonly InstalledPiPackage[]> {
    const settings = await readJson(paths.agentSettingsPath);
    const rawPackages = Array.isArray(settings["packages"]) ? settings["packages"] : [];
    const results: InstalledPiPackage[] = [];
    for (const entry of rawPackages) {
      const source = sourceOf(entry);
      if (!source) continue;
      const parsedNpm = parseNpmSource(source);
      if (parsedNpm) {
        const details = await inspectNpmPackageDir(paths.omoNpmDir, parsedNpm.name);
        results.push({
          source,
          kind: "npm",
          name: parsedNpm.name,
          version: details.version ?? parsedNpm.version,
          description: details.description,
          installedOnDisk: details.installedOnDisk,
          resources: details.resources,
        });
      } else {
        results.push({
          source,
          kind: packageKind(source),
          name: source,
          version: null,
          description: null,
          installedOnDisk: true,
          resources: [],
        });
      }
    }
    return results;
  }

  return {
    listInstalled,

    async search(rawQuery?: string): Promise<PiPackageSearchResult> {
      const query = rawQuery?.trim() ?? "";
      const registry = (paths.env["FRIDAY_NPM_REGISTRY"]?.trim() || DEFAULT_NPM_REGISTRY).replace(
        /\/+$/,
        "",
      );
      const url = new URL("/-/v1/search", `${registry}/`);
      url.searchParams.set(
        "text",
        query.length > 0 ? `keywords:pi-package ${query}` : "keywords:pi-package",
      );
      url.searchParams.set("size", "20");
      let response: Response;
      try {
        response = await fetch(url, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
        });
      } catch (error) {
        if (error instanceof Error)
          throw new FridayError({
            status: 500,
            detail: "Could not reach the npm package catalog.",
          });
        throw error;
      }
      if (!response.ok)
        throw new FridayError({
          status: 500,
          detail: `npm catalog search failed (${response.status}).`,
        });
      const parsed = npmSearchResponseSchema.safeParse(await response.json());
      if (!parsed.success)
        throw new FridayError({ status: 500, detail: "Unexpected npm search response." });
      const installedNames = new Set((await listInstalled()).map((pkg) => pkg.name));
      return {
        total: parsed.data.total,
        packages: parsed.data.objects.map(({ package: pkg }): PiPackageSearchItem => ({
          name: pkg.name,
          version: pkg.version,
          description: pkg.description,
          keywords: pkg.keywords,
          publisher: pkg.publisher?.username ?? null,
          date: pkg.date ?? null,
          npmUrl: safeHttpUrl(pkg.links?.npm),
          repositoryUrl: safeHttpUrl(pkg.links?.repository ?? pkg.links?.homepage),
          installed: installedNames.has(pkg.name),
        })),
      };
    },

    async install(input: z.infer<typeof piPackageInstallInput>): Promise<InstalledPiPackage> {
      const parsed = piPackageInstallInput.safeParse(input);
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid npm package name or version." });
      await ensureSettingsWritable();
      if (mutating)
        throw new FridayError({ status: 409, detail: "Another package operation is in progress." });
      mutating = true;
      try {
        await NodeFSP.mkdir(paths.omoNpmDir, { recursive: true, mode: 0o700 });
        const manifestPath = NodePath.join(paths.omoNpmDir, "package.json");
        if (Object.keys(await readJson(manifestPath)).length === 0)
          await updateJson(manifestPath, () => ({ name: "friday-agent-packages", private: true }));
        const spec = parsed.data.version
          ? `${parsed.data.packageName}@${parsed.data.version}`
          : parsed.data.packageName;
        const registry = paths.env["FRIDAY_NPM_REGISTRY"]?.trim();
        const args = [
          "install",
          "--prefix",
          paths.omoNpmDir,
          "--no-audit",
          "--no-fund",
          "--ignore-scripts",
          "--save",
          ...(registry ? [`--registry=${registry}`] : []),
          "--",
          spec,
        ];
        try {
          await execFile("npm", args, {
            cwd: paths.omoNpmDir,
            env: paths.engineEnv,
            timeout: 90_000,
            killSignal: "SIGKILL",
            maxBuffer: 2 * 1024 * 1024,
          });
        } catch (error) {
          if (error instanceof Error)
            throw new FridayError({
              status: 500,
              detail: `Could not install ${spec} into the agent directory.`,
            });
          throw error;
        }
        const source = `npm:${spec}`;
        await updateJson(paths.agentSettingsPath, (current) => {
          const existing = Array.isArray(current["packages"]) ? current["packages"] : [];
          const filtered = existing.filter((entry) => {
            const entrySource = sourceOf(entry);
            if (!entrySource) return true;
            const entryNpm = parseNpmSource(entrySource);
            return entryNpm ? entryNpm.name !== parsed.data.packageName : entrySource !== source;
          });
          return { ...current, packages: [...filtered, source] };
        });
        const installed = (await listInstalled()).find(
          (pkg) => pkg.name === parsed.data.packageName,
        );
        if (!installed)
          throw new FridayError({ status: 500, detail: "Installed package was not recorded." });
        return installed;
      } finally {
        mutating = false;
      }
    },

    async remove(input: z.infer<typeof piPackageRemoveInput>) {
      const parsed = piPackageRemoveInput.safeParse(input);
      if (!parsed.success)
        throw new FridayError({ status: 400, detail: "Invalid package source." });
      await ensureSettingsWritable();
      if (mutating)
        throw new FridayError({ status: 409, detail: "Another package operation is in progress." });
      mutating = true;
      try {
        const targetNpm = parseNpmSource(parsed.data.source);
        let removed = false;
        await updateJson(paths.agentSettingsPath, (current) => {
          const existing = Array.isArray(current["packages"]) ? current["packages"] : [];
          const next = existing.filter((entry) => {
            const entrySource = sourceOf(entry);
            if (!entrySource) return true;
            const entryNpm = parseNpmSource(entrySource);
            const match =
              entrySource === parsed.data.source ||
              (targetNpm !== null && entryNpm !== null && entryNpm.name === targetNpm.name);
            if (match) removed = true;
            return !match;
          });
          if (!removed) throw new FridayError({ status: 404, detail: "Package not found." });
          return { ...current, packages: next };
        });
        if (targetNpm) {
          try {
            await execFile(
              "npm",
              [
                "uninstall",
                "--prefix",
                paths.omoNpmDir,
                "--no-audit",
                "--no-fund",
                "--ignore-scripts",
                "--",
                targetNpm.name,
              ],
              {
                cwd: paths.omoNpmDir,
                env: paths.engineEnv,
                timeout: 60_000,
                killSignal: "SIGKILL",
                maxBuffer: 1024 * 1024,
              },
            );
          } catch (error) {
            if (!(error instanceof Error)) throw error;
            await NodeFSP.rm(
              NodePath.join(paths.omoNpmDir, "node_modules", ...targetNpm.name.split("/")),
              { recursive: true, force: true },
            );
          }
        }
        return { ok: true as const };
      } finally {
        mutating = false;
      }
    },
  };
}
