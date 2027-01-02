/**
 * Project close: a delivered campaign's verified scratch is deleted, not kept in quarantine. Every file
 * still passes the journalled quarantine and purge checks; anything doubtful stays where it is.
 */
import { join } from "node:path";
import { collectEvidence, normalizeEvidencePath } from "./cleanup-evidence.js";
import type { Evidence } from "./cleanup-evidence.js";
import { reconcileJournal } from "./cleanup-journal.js";
import { withProjectLock } from "./cleanup-lock.js";
import { purgeEntry, quarantineFile, removeEmptyDir, restoreEntry } from "./cleanup-moves.js";
import { lstatBig, realDirectory, resolveProjectTarget } from "./cleanup-paths.js";
import type { ProvenanceStore } from "./cleanup-provenance.js";
import { campaignDelivered } from "./cleanup-readiness.js";
import { CleanupRefusal, MAX_RESTORED_PATHS, QUARANTINE_DIR, WORK_DIR } from "./cleanup-types.js";
import type { CleanupCandidate, ProjectRecord, ProjectTarget, QuarantineEntry, ScratchRoot } from "./cleanup-types.js";
import { walk } from "./cleanup-walk.js";

export interface AutoCloseResult {
  ran: boolean;
  reclaimedCount: number;
  reclaimedBytes: number;
  skipped: Array<{ path: string; reason: string }>;
  errors: Array<{ path: string; reason: string }>;
  blockers: string[];
  /** Something is still using the project, or the pass was cut short, so try again later. */
  busy: boolean;
}

export interface AutoCloseOptions {
  /** Restricts the close to scratch this session's delegations created. */
  sessionID?: string;
  signal?: AbortSignal;
}

export interface AutoCloseDeps {
  store: ProvenanceStore;
  now: () => number;
  retentionMs: number;
  activity: (project: ProjectTarget) => string | undefined;
  inspect: (project: ProjectTarget, anomalies: string[], minAgeMs: number) => Promise<{
    record: ProjectRecord | undefined;
    candidates: CleanupCandidate[];
    blockers: string[];
    evidence: Evidence;
  }>;
  tidy: (project: ProjectTarget, emptied: readonly string[], owned: (root: ScratchRoot) => boolean) => Promise<void>;
}

/** The normal state of a campaign that is still being worked on. */
export const NOT_DELIVERED = "project has no finished deliverables yet";

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A worker that finished cleanly, launched by the closing session, whose file nobody asked back. */
const reclaimable = (root: ScratchRoot, sessionID: string | undefined, path?: string): boolean =>
  root.state === "terminal" && root.childOutcome === "completed"
  && (sessionID === undefined || root.parentSessionId === sessionID)
  && (root.restoredPaths?.length ?? 0) < MAX_RESTORED_PATHS
  && (path === undefined || !root.restoredPaths?.includes(path));

const namedByQa = (project: ProjectTarget, evidence: Evidence, entry: QuarantineEntry): boolean =>
  evidence.files.has(`${entry.dev}:${entry.ino}`)
  || evidence.paths.has(normalizeEvidencePath(`${project.relative}/${entry.originRel}`));

async function reclaim(
  deps: AutoCloseDeps,
  project: ProjectTarget,
  options: AutoCloseOptions,
  result: AutoCloseResult,
): Promise<void> {
  const { store } = deps;
  const { sessionID, signal } = options;
  const read = await store.read(project.root);
  let anomalies: string[] = [];
  if (read.status === "ok" && read.record.roots.some((root) => root.pendingIntent) && !deps.activity(project)) {
    anomalies = await reconcileJournal(store, project);
  }
  // The age rule is off: the owner of every candidate is checked to have finished cleanly.
  const { record, candidates, blockers } = await deps.inspect(project, anomalies, 0);
  if (blockers.length === 0 && !campaignDelivered(project)) blockers.push(NOT_DELIVERED);
  if (blockers.length > 0) {
    result.blockers.push(...blockers);
    result.busy = !!deps.activity(project) || !!record?.roots.some((root) => root.state === "active");
    return;
  }
  result.ran = true;

  const stopReason = (): string | undefined => (signal?.aborted ? "the plugin is shutting down." : deps.activity(project));
  const stopped = (path: string): boolean => {
    const reason = stopReason();
    if (!reason) return false;
    result.busy = true;
    result.skipped.push({ path, reason });
    return true;
  };
  const rootNow = async (callId: string): Promise<ScratchRoot | undefined> => {
    const current = await store.read(project.root);
    return current.status === "ok" ? current.record.roots.find((item) => item.callId === callId) : undefined;
  };
  /** Why the quarantined file may no longer be deleted, judged on provenance and QA reports as they are now. */
  const veto = async (callId: string, entry: QuarantineEntry): Promise<string | undefined> => {
    const busy = deps.activity(project);
    if (busy) {
      result.busy = true;
      return busy;
    }
    const root = await rootNow(callId);
    if (!root || !reclaimable(root, sessionID, entry.originRel)) return "its worker is no longer confirmed finished.";
    const found = walk(project.root, true);
    const evidence = collectEvidence(project, found.files);
    return found.problem ?? evidence.problem ?? (namedByQa(project, evidence, entry) ? "QA evidence" : undefined);
  };
  const purge = async (root: ScratchRoot, entry: QuarantineEntry): Promise<boolean> => {
    const path = entry.originRel;
    const reason = await veto(root.callId, entry);
    if (reason) {
      result.skipped.push({ path, reason });
      return false;
    }
    const outcome = await purgeEntry(store, project, root, entry);
    if (outcome.done) {
      result.reclaimedCount += 1;
      result.reclaimedBytes += outcome.bytes;
    } else (outcome.anomaly ? result.errors : result.skipped).push({ path, reason: outcome.reason });
    return true;
  };

  const expired = record?.roots.flatMap((root) => root.quarantineEntries
    .filter((entry) => deps.now() - entry.quarantinedAt >= deps.retentionMs)
    .filter((entry) => reclaimable(root, sessionID, entry.originRel))
    .map((entry) => ({ root, entry }))) ?? [];
  const moved: string[] = [];
  for (const candidate of candidates.filter((item) => item.class === "QUARANTINE")) {
    const { path, callId } = candidate;
    const owner = record?.roots.find((root) => root.callId === callId);
    if (!callId || !owner || !reclaimable(owner, sessionID, path)) continue;
    if (stopped(path)) continue;
    try {
      const current = await rootNow(callId);
      if (!current || !reclaimable(current, sessionID, path)) continue;
      const outcome = await quarantineFile(store, project, candidate);
      if (!outcome.done) {
        (outcome.anomaly ? result.errors : result.skipped).push({ path, reason: outcome.reason });
        continue;
      }
      const root = await rootNow(callId);
      const entry = root?.quarantineEntries.filter((item) => item.originRel === path).at(-1);
      if (!root || !entry) continue;
      if (await purge(root, entry)) moved.push(path);
      // Vetoed after the move: the file goes back, without counting as a restore somebody asked for.
      else await restoreEntry(store, project, root, entry, false);
    } catch (error) {
      result.errors.push({ path, reason: messageOf(error) });
    }
  }
  for (const { root, entry } of expired) {
    if (stopped(entry.originRel)) continue;
    try {
      await purge(root, entry);
    } catch (error) {
      result.errors.push({ path: entry.originRel, reason: messageOf(error) });
    }
  }
  await deps.tidy(project, moved, (root) => reclaimable(root, sessionID));
}

export async function autoCloseProject(
  deps: AutoCloseDeps,
  workspaceRoot: string,
  projectId: string,
  options: AutoCloseOptions = {},
): Promise<AutoCloseResult> {
  const result: AutoCloseResult = {
    ran: false, reclaimedCount: 0, reclaimedBytes: 0, skipped: [], errors: [], blockers: [], busy: false,
  };
  if (options.signal?.aborted) return { ...result, busy: true };
  try {
    const project = resolveProjectTarget(workspaceRoot, projectId);
    const work = join(project.root, WORK_DIR);
    // A project without scratch is left exactly as it is, without even a lock folder.
    if (!lstatBig(work)) return result;
    if (!realDirectory(project.root, [WORK_DIR])) {
      result.blockers.push(`${WORK_DIR} is not a real folder.`);
      return result;
    }
    // Only recorded scratch is reclaimed, so without a usable record not even the lock file is written.
    const { status } = await deps.store.read(project.root);
    if (status !== "ok") {
      result.blockers.push(`the host provenance record is ${status}.`);
      return result;
    }
    await withProjectLock(project, () => reclaim(deps, project, options, result));
    if (result.ran) {
      removeEmptyDir(join(work, QUARANTINE_DIR));
      // Only after the lock is released, since the lock file lives in this folder.
      removeEmptyDir(work);
    }
  } catch (error) {
    // Includes a lock held by another cleanup.
    result.busy ||= error instanceof CleanupRefusal;
    result.blockers.push(messageOf(error));
  }
  return result;
}
