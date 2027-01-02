/**
 * Journalled single-file moves: quarantine, exclusive restore and purge. After each journal write,
 * the folders and the file are re-checked synchronously, with no await before the mutation.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, renameSync, rmdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { hashFileAsync, readIdentity, sameContent, unchanged } from "./cleanup-hash.js";
import { chainIntact, ensureDirChain, exclusiveRestore, lstatBig, realDirectory } from "./cleanup-paths.js";
import type { ProvenanceStore } from "./cleanup-provenance.js";
import {
  BACKUP_RECORD_ID, CLEANUP_LIMITS, MAX_RESTORED_PATHS, QUARANTINE_DIR, WORK_DIR,
} from "./cleanup-types.js";
import type {
  CleanupCandidate, FileIdentity, PendingIntent, ProjectTarget, QuarantineEntry, ScratchRoot,
} from "./cleanup-types.js";

export type MoveOutcome = { done: true; bytes: number } | { done: false; reason: string; anomaly?: boolean };

const skip = (reason: string, anomaly = false): MoveOutcome => ({ done: false, reason, ...(anomaly ? { anomaly } : {}) });
const LATE_CHANGE = "changed while the move was being journalled";

export function removeEmptyDir(path: string): void {
  try {
    rmdirSync(path);
  } catch {
    // Not empty, or already gone.
  }
}

export const quarantinePath = (project: ProjectTarget, id: string, name: string): string =>
  join(project.root, WORK_DIR, QUARANTINE_DIR, id, name);

export function changeRoot(
  store: ProvenanceStore,
  project: ProjectTarget,
  callId: string,
  change: (root: ScratchRoot) => void,
): Promise<void> {
  return store.update(project.root, (record) => {
    const root = record.roots.find((item) => item.callId === callId);
    if (root) change(root);
  });
}

const intentOf = (op: PendingIntent["op"], entry: QuarantineEntry): PendingIntent => ({
  op, quarantineId: entry.id, quarantineName: `${entry.id}/${entry.name}`, originRel: entry.originRel,
  dev: entry.dev, ino: entry.ino, size: entry.size, sha256: entry.sha256, at: Date.now(),
});

const clearIntent = (root: ScratchRoot): void => {
  delete root.pendingIntent;
};

export async function quarantineFile(
  store: ProvenanceStore,
  project: ProjectTarget,
  candidate: CleanupCandidate,
): Promise<MoveOutcome> {
  const { identity, callId } = candidate;
  if (!identity || !callId) return skip("not eligible");
  const parts = candidate.path.split("/");
  const originParts = parts.slice(0, -1);
  const origin = join(project.root, ...parts);
  const current = realDirectory(project.root, originParts) ? await readIdentity(origin) : undefined;
  if (!current || !sameContent(current, identity) || current.mtimeMs !== identity.mtimeMs) {
    return skip("changed since the plan");
  }
  const id = randomBytes(12).toString("hex");
  const name = parts.at(-1)!;
  const entry: QuarantineEntry = {
    id, originRel: candidate.path, name, dev: identity.dev, ino: identity.ino, size: identity.size,
    sha256: identity.sha256, quarantinedAt: 0,
  };
  const folderParts = [WORK_DIR, QUARANTINE_DIR, id];
  const folder = join(ensureDirChain(project.root, [WORK_DIR, QUARANTINE_DIR]), id);
  mkdirSync(folder);
  const target = join(folder, name);
  let journalled = false;
  await store.update(project.root, (record) => {
    let root = record.roots.find((item) => item.callId === callId);
    if (!root && callId === BACKUP_RECORD_ID) {
      // It has no scratch folder, so its folder identity matches nothing.
      root = {
        callId, projectId: project.projectId, canonicalProjectRoot: project.root, rootDev: "0", rootIno: "0",
        createdAt: Date.now(), state: "terminal", quarantineEntries: [],
      };
      record.roots.push(root);
    }
    if (!root || root.quarantineEntries.length >= CLEANUP_LIMITS.maxQuarantineEntries || root.pendingIntent) return;
    root.pendingIntent = intentOf("quarantine", entry);
    journalled = true;
  });
  const refuse = async (reason: string): Promise<MoveOutcome> => {
    if (journalled) await changeRoot(store, project, callId, clearIntent);
    removeEmptyDir(folder);
    return skip(reason);
  };
  if (!journalled) return refuse("the quarantine journal is full or busy");
  if (!chainIntact(project, originParts) || !chainIntact(project, folderParts) || lstatBig(target)
    || !unchanged(origin, current)) {
    return refuse(LATE_CHANGE);
  }
  try {
    renameSync(origin, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return refuse(code === "EXDEV" ? "cross-device move is not supported" : `could not be moved (${code ?? "error"})`);
  }
  if (!chainIntact(project, folderParts)) return skip("the quarantine folder changed during the move", true);
  const moved = await readIdentity(target);
  if (!moved || !sameContent(moved, identity)) {
    // Something else was at the path: put exactly that back, never over a newer file.
    const intact = (): boolean => chainIntact(project, originParts) && chainIntact(project, folderParts);
    let returned = false;
    try {
      if (lstatBig(target)?.isFile()) {
        const sha256 = await hashFileAsync(target);
        returned = intact() && await exclusiveRestore(target, origin, sha256, intact) === "restored";
      } else if (intact() && !lstatBig(origin)) {
        renameSync(target, origin);
        returned = true;
      }
    } catch {
      returned = false;
    }
    if (returned) {
      await changeRoot(store, project, callId, clearIntent);
      removeEmptyDir(folder);
    }
    return skip(returned ? "changed during the move; put back" : "changed during the move; kept in quarantine", true);
  }
  await changeRoot(store, project, callId, (root) => {
    root.quarantineEntries.push({ ...entry, quarantinedAt: Date.now() });
    clearIntent(root);
  });
  return { done: true, bytes: identity.size };
}

/** The quarantined bytes, only while they still match what was recorded. */
async function verifiedSource(
  project: ProjectTarget,
  entry: QuarantineEntry,
): Promise<{ source: string; identity: FileIdentity } | undefined> {
  if (!realDirectory(project.root, [WORK_DIR, QUARANTINE_DIR, entry.id])) return undefined;
  const source = quarantinePath(project, entry.id, entry.name);
  const identity = await readIdentity(source);
  return identity && sameContent(identity, entry) ? { source, identity } : undefined;
}

export async function restoreEntry(
  store: ProvenanceStore,
  project: ProjectTarget,
  root: ScratchRoot,
  entry: QuarantineEntry,
  /** False when cleanup takes back its own move; only a requested restore protects the file later. */
  explicit = true,
): Promise<MoveOutcome> {
  const verified = await verifiedSource(project, entry);
  if (!verified) return skip("the quarantined file no longer matches its record", true);
  const { source, identity } = verified;
  // The backup record has no scratch folder to adopt.
  const rootDir = root.callId === BACKUP_RECORD_ID ? undefined : join(project.root, WORK_DIR, root.callId);
  const existed = rootDir !== undefined && lstatBig(rootDir) !== undefined;
  const parts = entry.originRel.split("/");
  const parent = ensureDirChain(project.root, parts.slice(0, -1));
  // Only a folder made here is adopted; one somebody else made stays report-only.
  const made = rootDir === undefined || existed ? undefined : lstatBig(rootDir)!;
  await changeRoot(store, project, root.callId, (current) => {
    if (made) {
      current.rootDev = String(made.dev);
      current.rootIno = String(made.ino);
    }
    current.pendingIntent = intentOf("restore", entry);
    // Recorded with the intent, so a restore finished by crash recovery is covered too.
    const restored = current.restoredPaths ?? [];
    if (explicit && restored.length < MAX_RESTORED_PATHS && !restored.includes(entry.originRel)) {
      current.restoredPaths = [...restored, entry.originRel];
    }
  });
  const intact = (): boolean =>
    chainIntact(project, parts.slice(0, -1)) && chainIntact(project, [WORK_DIR, QUARANTINE_DIR, entry.id]);
  if (!intact() || !unchanged(source, identity)) {
    await changeRoot(store, project, root.callId, clearIntent);
    return skip(LATE_CHANGE);
  }
  const outcome = await exclusiveRestore(source, join(parent, parts.at(-1)!), entry.sha256, intact);
  if (outcome === "unsafe") return skip("a folder changed during the restore; run plan again", true);
  await changeRoot(store, project, root.callId, (current) => {
    if (outcome === "restored") current.quarantineEntries = current.quarantineEntries.filter((item) => item.id !== entry.id);
    clearIntent(current);
  });
  if (outcome === "conflict") return skip("conflict: a file already exists at the original path");
  if (outcome === "mismatch") return skip("the restored copy did not verify; kept in quarantine", true);
  removeEmptyDir(dirname(source));
  return { done: true, bytes: entry.size };
}

export async function purgeEntry(
  store: ProvenanceStore,
  project: ProjectTarget,
  root: ScratchRoot,
  entry: QuarantineEntry,
): Promise<MoveOutcome> {
  const verified = await verifiedSource(project, entry);
  if (!verified) return skip("the quarantined file no longer matches its record", true);
  const { source, identity } = verified;
  await changeRoot(store, project, root.callId, (current) => {
    current.pendingIntent = intentOf("purge", entry);
  });
  if (!chainIntact(project, [WORK_DIR, QUARANTINE_DIR, entry.id]) || !unchanged(source, identity)) {
    await changeRoot(store, project, root.callId, clearIntent);
    return skip(LATE_CHANGE, true);
  }
  unlinkSync(source);
  removeEmptyDir(dirname(source));
  await changeRoot(store, project, root.callId, (current) => {
    current.quarantineEntries = current.quarantineEntries.filter((item) => item.id !== entry.id);
    clearIntent(current);
  });
  return { done: true, bytes: entry.size };
}
