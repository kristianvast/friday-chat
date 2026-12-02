// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";

const FailureStatusSchema = Schema.Literals([400, 403, 404, 409, 500]);

export class FridayError extends Schema.TaggedError<FridayError>()("FridayError", {
  status: FailureStatusSchema,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export const isFridayError = Schema.is(FridayError);

export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function object(value: unknown): JsonObject {
  return isObject(value) ? value : {};
}

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

export function inside(root: string, target: string): boolean {
  const path = NodePath.relative(root, target);
  return path !== ".." && !path.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(path);
}

export async function readText(path: string, maxBytes: number): Promise<string> {
  const fd = await NodeFSP.open(
    path,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
  );
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size > maxBytes) {
      throw new FridayError({
        status: 400,
        detail: "Not a supported file or the file is too large.",
      });
    }
    const buffer = Buffer.alloc(Math.min(stat.size + 1, maxBytes + 1));
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    if (bytesRead > stat.size)
      throw new FridayError({ status: 409, detail: "File changed while being read." });
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await fd.close();
  }
}

export async function readJson(path: string): Promise<JsonObject> {
  let value: unknown;
  try {
    value = JSON.parse(await readText(path, 8 * 1024 * 1024));
  } catch (error) {
    if (hasCode(error, "ENOENT")) return {};
    if (error instanceof SyntaxError)
      throw new FridayError({ status: 500, detail: "Configuration is not valid JSON." });
    throw error;
  }
  if (!isObject(value))
    throw new FridayError({ status: 500, detail: "Configuration must be a JSON object." });
  return value;
}

export async function atomicWrite(path: string, contents: string): Promise<void> {
  const directory = NodePath.dirname(path);
  await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = NodePath.join(directory, `.friday-${NodeCrypto.randomUUID()}.tmp`);
  const fd = await NodeFSP.open(temporary, "wx", 0o600);
  try {
    try {
      await fd.writeFile(contents, "utf8");
      await fd.sync();
    } finally {
      await fd.close();
    }
    await NodeFSP.rename(temporary, path);
  } finally {
    await NodeFSP.rm(temporary, { force: true });
  }
}

const writes = new Map<string, Promise<unknown>>();

export async function updateJson(
  path: string,
  transform: (current: JsonObject) => JsonObject,
): Promise<JsonObject> {
  const predecessor = writes.get(path);
  const write = (async () => {
    if (predecessor)
      await predecessor.then(
        () => undefined,
        () => undefined,
      );
    const next = transform(await readJson(path));
    await atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`);
    return next;
  })();
  writes.set(path, write);
  try {
    return await write;
  } finally {
    if (writes.get(path) === write) writes.delete(path);
  }
}
