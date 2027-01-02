/** Deterministic plan, apply, restore and purge. No caller supplies a path. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { autoCloseProject } from "./cleanup-auto-close.js";
import { normalizeEvidencePath } from "./cleanup-evidence.js";
import { sameContent } from "./cleanup-hash.js";
import { reconcileJournal } from "./cleanup-journal.js";
import { withProjectLock } from "./cleanup-lock.js";
import { purgeEntry, quarantineFile, removeEmptyDir, restoreEntry } from "./cleanup-moves.js";
import { isBackupPath, lstatBig, resolveProjectTarget } from "./cleanup-paths.js";
import { demote, scanProject } from "./cleanup-scan.js";
import { BACKUP_RECORD_ID, CLEANUP_LIMITS, CleanupRefusal, endedUnsuccessfully, EXTERNAL_WRITER_NOTE, QUARANTINE_DIR, WORK_DIR, } from "./cleanup-types.js";
const entriesOf = (record) => record?.roots.flatMap((root) => root.quarantineEntries.map((entry) => ({ root, entry }))) ?? [];
export function createCleanupEngine(options) {
    const { store } = options;
    const now = options.now ?? Date.now;
    const minAgeMs = options.minAgeMs ?? CLEANUP_LIMITS.minAgeMs;
    const retentionMs = (options.retentionDays ?? CLEANUP_LIMITS.retentionDays) * 86_400_000;
    const plans = new Map();
    const activity = (project) => {
        try {
            return options.getActivity(project.root);
        }
        catch {
            return "the activity state is unknown.";
        }
    };
    /** `plannedBackups` is passed by manual plan and apply only, the one flow that may run without a record. */
    const inspect = async (project, anomalies = [], youngest = minAgeMs, plannedBackups) => {
        // A failure leaves the roots active, which keeps the project read-only.
        if (!activity(project))
            await options.settleStale?.(project.root).catch(() => undefined);
        const read = await store.read(project.root);
        const record = read.status === "ok" ? read.record : undefined;
        const scan = await scanProject(project, record, { minAgeMs: youngest, now: now() });
        const busy = activity(project);
        // HyperFrames backups need no record; anything in `.oc-work` still does.
        const unrecorded = read.status === "missing" && plannedBackups !== undefined
            && (plannedBackups || scan.candidates.some((item) => isBackupPath(item.path)))
            && !scan.candidates.some((item) => item.path.startsWith(`${WORK_DIR}/`));
        const blockers = [
            ...(read.status === "ok" || unrecorded ? [] : [`the host provenance record is ${read.status}.`]),
            ...scan.blockers,
            ...(busy ? [busy] : []),
            ...anomalies,
            // A second journalled operation must never overwrite an unresolved one.
            ...(anomalies.length === 0 && record?.roots.some((root) => root.pendingIntent)
                ? ["an interrupted operation is unresolved; run plan again."]
                : []),
        ];
        const candidates = blockers.length > 0 ? demote(scan.candidates, "project is read-only") : scan.candidates;
        return { record, candidates, blockers, evidence: scan.evidence };
    };
    const planFor = (project, planId) => {
        const plan = plans.get(planId);
        if (!plan || plan.projectId !== project.projectId || now() - plan.createdAt > CLEANUP_LIMITS.planTtlMs) {
            throw new CleanupRefusal("unknown or expired planId; run plan again.");
        }
        if (plan.root !== project.root || plan.dev !== project.dev || plan.ino !== project.ino) {
            throw new CleanupRefusal("the project folder changed since the plan.");
        }
        return plan;
    };
    const readOnly = (blockers) => {
        if (blockers.length > 0)
            throw new CleanupRefusal(`the project is read-only: ${blockers.join(" ")}`);
    };
    /** Removes emptied plugin folders and forgets finished roots that hold nothing. */
    const tidy = async (project, emptied = [], owned = () => true) => {
        // Only scratch folders are plugin-made; emptied project folders stay.
        for (const path of emptied.filter((item) => item.startsWith(`${WORK_DIR}/`))) {
            const parts = path.split("/");
            for (let length = parts.length - 1; length > 2; length -= 1) {
                removeEmptyDir(join(project.root, ...parts.slice(0, length)));
            }
        }
        // An update would create a record for a project that has none.
        if ((await store.read(project.root)).status !== "ok")
            return;
        await store.update(project.root, (record) => {
            record.roots = record.roots.filter((root) => {
                if (root.callId === BACKUP_RECORD_ID)
                    return root.quarantineEntries.length > 0 || !!root.pendingIntent;
                if (root.state !== "terminal" || endedUnsuccessfully(root) || root.pendingIntent || !owned(root))
                    return true;
                const path = join(project.root, WORK_DIR, root.callId);
                removeEmptyDir(path);
                if (lstatBig(path))
                    return true;
                // A removed folder's inode can be reused, so it must never match a later folder.
                root.rootDev = "0";
                root.rootIno = "0";
                return root.quarantineEntries.length > 0;
            });
        });
    };
    return {
        /** Deletes a closed project's verified scratch; reports instead of throwing. */
        autoClose(workspaceRoot, projectId, how) {
            return autoCloseProject({ store, now, retentionMs, activity, inspect, tidy }, workspaceRoot, projectId, how);
        },
        async plan(workspaceRoot, projectId) {
            const project = resolveProjectTarget(workspaceRoot, projectId);
            const before = await store.read(project.root);
            let anomalies = [];
            if (before.status === "ok" && before.record.roots.some((root) => root.pendingIntent)) {
                anomalies = activity(project)
                    ? ["an interrupted operation is waiting for the project to be idle."]
                    : await withProjectLock(project, () => reconcileJournal(store, project));
            }
            const { record, candidates, blockers } = await inspect(project, anomalies, minAgeMs, false);
            const quarantine = entriesOf(record).map(({ entry }) => ({
                quarantineId: entry.id, path: entry.originRel, bytes: entry.size,
                expired: now() - entry.quarantinedAt >= retentionMs,
            }));
            const planId = randomUUID();
            plans.set(planId, Object.freeze({
                projectId, root: project.root, dev: project.dev, ino: project.ino, createdAt: now(),
                candidates: Object.freeze(candidates),
                expired: Object.freeze(quarantine.filter((item) => item.expired).map((item) => item.quarantineId)),
            }));
            if (plans.size > CLEANUP_LIMITS.maxPlans)
                plans.delete(plans.keys().next().value);
            const counts = { PROTECT: 0, QUARANTINE: 0, REVIEW: 0 };
            const bytes = { PROTECT: 0, QUARANTINE: 0, REVIEW: 0 };
            for (const item of candidates) {
                counts[item.class] += 1;
                bytes[item.class] += item.bytes;
            }
            return {
                action: "plan", planId, projectId, projectRoot: project.root, rootDev: project.dev,
                rootIno: project.ino, readOnly: blockers, counts, bytes,
                candidates: candidates.slice(0, CLEANUP_LIMITS.maxListed).map(({ identity: _identity, ...item }) => item),
                omitted: Math.max(0, candidates.length - CLEANUP_LIMITS.maxListed),
                quarantine: quarantine.slice(0, CLEANUP_LIMITS.maxListed),
                note: EXTERNAL_WRITER_NOTE,
            };
        },
        async apply(workspaceRoot, projectId, planId) {
            const project = resolveProjectTarget(workspaceRoot, projectId);
            const plan = planFor(project, planId);
            return withProjectLock(project, async () => {
                const plannedBackups = plan.candidates.some((item) => isBackupPath(item.path));
                const { candidates, blockers } = await inspect(project, [], minAgeMs, plannedBackups);
                readOnly(blockers);
                plans.delete(planId);
                const current = new Map(candidates.map((item) => [item.path, item]));
                const skipped = [];
                const errors = [];
                const moved = [];
                let quarantinedBytes = 0;
                for (const planned of plan.candidates.filter((item) => item.class === "QUARANTINE")) {
                    const { path } = planned;
                    const fresh = current.get(path);
                    const unchanged = fresh?.identity && planned.identity && sameContent(fresh.identity, planned.identity)
                        && fresh.identity.mtimeMs === planned.identity.mtimeMs;
                    const busy = activity(project);
                    if (!unchanged || busy) {
                        skipped.push({ path, reason: busy ?? "changed since the plan" });
                        continue;
                    }
                    try {
                        const outcome = await quarantineFile(store, project, fresh);
                        if (outcome.done) {
                            moved.push(path);
                            quarantinedBytes += outcome.bytes;
                        }
                        else
                            (outcome.anomaly ? errors : skipped).push({ path, reason: outcome.reason });
                    }
                    catch (error) {
                        errors.push({ path, reason: error instanceof Error ? error.message : String(error) });
                    }
                }
                await tidy(project, moved);
                const record = await store.read(project.root);
                return {
                    action: "apply", projectId, quarantinedCount: moved.length, quarantinedBytes, reclaimedBytes: 0,
                    protectedCount: candidates.filter((item) => item.class === "PROTECT").length,
                    reviewCount: candidates.filter((item) => item.class === "REVIEW").length,
                    quarantine: entriesOf(record.status === "ok" ? record.record : undefined)
                        .filter(({ entry }) => moved.includes(entry.originRel))
                        .slice(0, CLEANUP_LIMITS.maxListed)
                        .map(({ entry }) => ({ quarantineId: entry.id, path: entry.originRel })),
                    skipped, errors, note: EXTERNAL_WRITER_NOTE,
                };
            });
        },
        async restore(workspaceRoot, projectId, quarantineId) {
            const project = resolveProjectTarget(workspaceRoot, projectId);
            return withProjectLock(project, async () => {
                const { record, blockers } = await inspect(project);
                readOnly(blockers);
                const found = entriesOf(record).find(({ entry }) => entry.id === quarantineId);
                if (!found)
                    throw new CleanupRefusal("unknown quarantineId for this project.");
                const outcome = await restoreEntry(store, project, found.root, found.entry);
                return {
                    action: "restore", projectId, quarantineId, path: found.entry.originRel,
                    restored: outcome.done, ...(outcome.done ? {} : { reason: outcome.reason }), note: EXTERNAL_WRITER_NOTE,
                };
            });
        },
        async purge(workspaceRoot, projectId, planId) {
            const project = resolveProjectTarget(workspaceRoot, projectId);
            const plan = planFor(project, planId);
            return withProjectLock(project, async () => {
                const { record, blockers, evidence } = await inspect(project);
                readOnly(blockers);
                plans.delete(planId);
                const skipped = [];
                let purgedCount = 0;
                let reclaimedBytes = 0;
                for (const { root, entry } of entriesOf(record)) {
                    if (!plan.expired.includes(entry.id) || now() - entry.quarantinedAt < retentionMs)
                        continue;
                    const busy = activity(project);
                    const protectedByQa = evidence.files.has(`${entry.dev}:${entry.ino}`)
                        || evidence.paths.has(normalizeEvidencePath(`${project.relative}/${entry.originRel}`));
                    const unfinished = endedUnsuccessfully(root);
                    const unowned = root.state !== "terminal";
                    if (busy || protectedByQa || unfinished || unowned) {
                        const kept = unfinished ? "its worker failed or was interrupted" : unowned ? "no confirmed owner" : "QA evidence";
                        skipped.push({ path: entry.originRel, reason: busy ?? kept });
                        continue;
                    }
                    try {
                        const outcome = await purgeEntry(store, project, root, entry);
                        if (outcome.done) {
                            purgedCount += 1;
                            reclaimedBytes += outcome.bytes;
                        }
                        else
                            skipped.push({ path: entry.originRel, reason: outcome.reason });
                    }
                    catch (error) {
                        skipped.push({ path: entry.originRel, reason: error instanceof Error ? error.message : String(error) });
                    }
                }
                await tidy(project);
                removeEmptyDir(join(project.root, WORK_DIR, QUARANTINE_DIR));
                return { action: "purge", projectId, purgedCount, reclaimedBytes, skipped, note: EXTERNAL_WRITER_NOTE };
            });
        },
    };
}
//# sourceMappingURL=cleanup-engine.js.map