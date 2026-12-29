/** One cleanup mutation per project, across processes. The lock belongs to whoever holds its token. */
import { randomBytes } from "node:crypto";
import { linkSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { ensureDirChain } from "./cleanup-paths.js";
import { CleanupRefusal, LOCK_NAME, WORK_DIR } from "./cleanup-types.js";
import type { ProjectTarget } from "./cleanup-types.js";

interface Owner {
  pid?: unknown;
  host?: unknown;
  token?: unknown;
}

function ownerOf(path: string): Owner | undefined {
  try {
    const owner: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof owner === "object" && owner !== null ? (owner as Owner) : undefined;
  } catch {
    return undefined;
  }
}

/** Only a lock whose owning process on this machine is gone may be taken over. */
function isStale(owner: Owner): boolean {
  if (owner.host !== hostname() || !Number.isInteger(owner.pid)) return false;
  try {
    process.kill(owner.pid as number, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** Moves a dead process's lock aside atomically; a lock that changed meanwhile is put back. */
export function removeStaleLock(path: string, stale: Owner, token: string): void {
  const aside = `${path}.stale-${token}`;
  try {
    renameSync(path, aside);
  } catch (error) {
    // Someone else moved it first.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const taken = ownerOf(aside);
  if (!taken || taken.token !== stale.token || taken.pid !== stale.pid) {
    try {
      linkSync(aside, path);
    } catch {
      // A newer lock is already there.
    }
  }
  unlinkSync(aside);
}

export async function withProjectLock<T>(project: ProjectTarget, task: () => Promise<T>): Promise<T> {
  const path = join(ensureDirChain(project.root, [WORK_DIR]), LOCK_NAME);
  const token = randomBytes(12).toString("hex");
  const take = (): boolean => {
    try {
      writeFileSync(path, JSON.stringify({ pid: process.pid, host: hostname(), token, createdAt: Date.now() }), {
        flag: "wx",
      });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
  };
  if (!take()) {
    const owner = ownerOf(path);
    if (owner && isStale(owner)) removeStaleLock(path, owner, token);
    if (!take()) throw new CleanupRefusal(`another cleanup holds ${WORK_DIR}/${LOCK_NAME} for this project.`);
  }
  try {
    return await task();
  } finally {
    if (ownerOf(path)?.token === token) unlinkSync(path);
  }
}
