/** Read-only classification of a project's files. */
import { readdirSync } from "node:fs";
import type { Dirent } from "node:fs";
import { join } from "node:path";
import { collectEvidence, normalizeEvidencePath } from "./cleanup-evidence.js";
import type { Evidence } from "./cleanup-evidence.js";
import { readIdentity } from "./cleanup-hash.js";
import { isBackupPath, isInside, isScratchName, lstatBig, realDirectory } from "./cleanup-paths.js";
import {
  BACKUP_RECORD_ID, CLEANUP_LIMITS, endedUnsuccessfully, LOCK_NAME, QUARANTINE_DIR, WORK_DIR,
} from "./cleanup-types.js";
import type { CleanupCandidate, ProjectRecord, ProjectTarget } from "./cleanup-types.js";
import { walk } from "./cleanup-walk.js";
import type { Walked } from "./cleanup-walk.js";

const LEGACY_AREAS: ReadonlySet<string> = new Set(["sources", "qa", "exports"]);

export interface Scan {
  candidates: CleanupCandidate[];
  /** Reasons that make the whole project read-only. */
  blockers: string[];
  evidence: Evidence;
}

/** Quarantine folders the host record knows nothing about; reported, never deleted. */
function orphanQuarantine(project: ProjectTarget, record: ProjectRecord | undefined): CleanupCandidate[] {
  const directory = realDirectory(project.root, [WORK_DIR, QUARANTINE_DIR]);
  if (!directory) return [];
  const known = new Set(record?.roots.flatMap((root) => [
    ...root.quarantineEntries.map((entry) => entry.id),
    ...(root.pendingIntent ? [root.pendingIntent.quarantineId] : []),
  ]));
  let entries: Dirent[];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((entry) => !known.has(entry.name)).slice(0, CLEANUP_LIMITS.maxScanEntries).map((entry) => ({
    path: `${WORK_DIR}/${QUARANTINE_DIR}/${entry.name}`, class: "REVIEW",
    reason: "quarantine folder without host provenance", bytes: 0,
  }));
}

export async function scanProject(
  project: ProjectTarget,
  record: ProjectRecord | undefined,
  options: { minAgeMs: number; now: number },
): Promise<Scan> {
  const found = walk(project.root, true);
  const evidence = collectEvidence(project, found.files);
  const blockers = [found.problem, evidence.problem].filter((reason): reason is string => !!reason);
  const active = record?.roots.filter((root) => root.state === "active") ?? [];
  if (active.length > 0) blockers.push(`scratch folder(s) still active: ${active.map((root) => root.callId).join(", ")}.`);
  let hashed = 0;

  const classify = async ({ rel, link }: Walked): Promise<CleanupCandidate | undefined> => {
    const parts = rel.split("/");
    const scratch = parts[0] === WORK_DIR;
    const backup = isBackupPath(rel);
    const area = parts[0]!.toLowerCase();
    if (!backup && !LEGACY_AREAS.has(area) && area !== WORK_DIR) return undefined;
    if (rel === `${WORK_DIR}/${LOCK_NAME}` || rel.startsWith(`${WORK_DIR}/${LOCK_NAME}.stale-`)) return undefined;
    const path = join(project.root, ...parts);
    const stat = lstatBig(path);
    const candidate = (kind: CleanupCandidate["class"], reason: string): CleanupCandidate =>
      ({ path: rel, class: kind, reason, bytes: stat?.isFile() ? Number(stat.size) : 0 });
    if (link || !stat?.isFile()) return candidate("REVIEW", "link or special file");
    if (evidence.files.has(`${stat.dev}:${stat.ino}`)
      || evidence.paths.has(normalizeEvidencePath(`${project.relative}/${rel}`))) {
      return candidate("PROTECT", "QA evidence");
    }
    if (!scratch && !backup) return candidate("REVIEW", "existing project folder; never cleaned");
    let callId = BACKUP_RECORD_ID;
    if (scratch) {
      const root = parts.length > 2
        ? record?.roots.find((item) => item.callId === parts[1] && item.callId !== BACKUP_RECORD_ID)
        : undefined;
      if (!root) return candidate("REVIEW", "no host provenance");
      if (root.state === "orphaned") return candidate("REVIEW", "no confirmed owner");
      if (endedUnsuccessfully(root)) return candidate("REVIEW", "its worker failed or was interrupted");
      const directory = realDirectory(project.root, [WORK_DIR, root.callId]);
      const rootStat = directory ? lstatBig(directory) : undefined;
      if (!rootStat || String(rootStat.dev) !== root.rootDev || String(rootStat.ino) !== root.rootIno) {
        return candidate("REVIEW", "scratch folder does not match its provenance");
      }
      if (!parts.slice(2).every(isScratchName)) return candidate("REVIEW", "unsafe file name");
      callId = root.callId;
    }
    if (stat.nlink !== 1n) return candidate("REVIEW", "hard link");
    if (!isInside(project.root, path)) return candidate("REVIEW", "resolves outside the project");
    // Filesystem clocks can run slightly ahead, so zero switches the age rule off.
    if (options.minAgeMs > 0 && options.now - Number(stat.mtimeMs) < options.minAgeMs) {
      return candidate("REVIEW", "changed too recently");
    }
    const size = Number(stat.size);
    if (size > CLEANUP_LIMITS.maxFileBytes) return candidate("REVIEW", "too large or unreadable");
    hashed += size;
    const identity = hashed <= CLEANUP_LIMITS.maxHashBytes ? await readIdentity(path) : undefined;
    if (!identity) return candidate("REVIEW", "too large or unreadable");
    const reason = backup ? "HyperFrames internal backup" : "temporary file of a finished delegation";
    return { ...candidate("QUARANTINE", reason), callId, identity };
  };

  const candidates: CleanupCandidate[] = [];
  for (const file of found.files) {
    const item = await classify(file);
    if (item) candidates.push(item);
  }
  return { candidates: [...candidates, ...orphanQuarantine(project, record)], blockers, evidence };
}

/** A blocked project offers nothing to move. */
export function demote(candidates: CleanupCandidate[], reason: string): CleanupCandidate[] {
  return candidates.map(({ identity: _identity, ...item }) =>
    item.class === "QUARANTINE" ? { ...item, class: "REVIEW", reason } : item);
}
