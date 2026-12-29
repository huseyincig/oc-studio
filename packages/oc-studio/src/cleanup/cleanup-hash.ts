/** File identity: chunked asynchronous hashing plus the synchronous stamp checked right before a mutation. */
import { createHash } from "node:crypto";
import { constants, lstatSync } from "node:fs";
import { open } from "node:fs/promises";
import { CLEANUP_LIMITS } from "./cleanup-types.js";
import type { FileIdentity } from "./cleanup-types.js";

const READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export async function hashFileAsync(path: string): Promise<string> {
  const handle = await open(path, READ_FLAGS);
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}

export type FileStamp = Omit<FileIdentity, "sha256">;

/** Metadata of a regular, singly linked file; undefined for anything else. */
export function stampOf(path: string): FileStamp | undefined {
  try {
    const stat = lstatSync(path, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.ino === 0n) return undefined;
    return {
      dev: String(stat.dev), ino: String(stat.ino), size: Number(stat.size), mtimeMs: Number(stat.mtimeMs),
      ctimeNs: String(stat.ctimeNs),
    };
  } catch {
    return undefined;
  }
}

/** True while nothing has written to, replaced or relinked the file since `stamp` was taken. */
export function unchanged(path: string, stamp: FileStamp): boolean {
  const now = stampOf(path);
  return !!now && now.dev === stamp.dev && now.ino === stamp.ino && now.size === stamp.size
    && now.mtimeMs === stamp.mtimeMs && now.ctimeNs === stamp.ctimeNs;
}

export async function readIdentity(path: string): Promise<FileIdentity | undefined> {
  const before = stampOf(path);
  if (!before || before.size > CLEANUP_LIMITS.maxFileBytes) return undefined;
  try {
    const sha256 = await hashFileAsync(path);
    return unchanged(path, before) ? { ...before, sha256 } : undefined;
  } catch {
    return undefined;
  }
}

export const sameContent = (
  a: Pick<FileIdentity, "dev" | "ino" | "size" | "sha256">,
  b: Pick<FileIdentity, "dev" | "ino" | "size" | "sha256">,
): boolean => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.sha256 === b.sha256;
