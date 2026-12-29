/** Creates one plugin-owned `.oc-work/<callId>/` folder and its provenance record. */
import { randomBytes } from "node:crypto";
import { mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { ensureDirChain, lstatBig, resolveProjectTarget } from "./cleanup-paths.js";
import { CLEANUP_LIMITS, WORK_DIR } from "./cleanup-types.js";
export function planScratchRoot(project) {
    const callId = `call-${randomBytes(8).toString("hex")}`;
    return {
        project,
        callId,
        line: `[oc-studio] Temporary and intermediate files (never deliverables) go only in ${project.relative}/${WORK_DIR}/${callId}/.`,
    };
}
export const rootPath = (scratch) => join(scratch.project.root, WORK_DIR, scratch.callId);
export function createScratchFolder(plan) {
    try {
        ensureDirChain(plan.project.root, [WORK_DIR]);
        mkdirSync(rootPath(plan));
        const stat = lstatBig(rootPath(plan));
        return { ...plan, rootDev: String(stat.dev), rootIno: String(stat.ino) };
    }
    catch {
        return undefined;
    }
}
/** Drops finished roots that hold nothing, so the record stays bounded. */
function prune(roots, projectRoot) {
    return roots.filter((root) => {
        if (root.state === "active" || root.quarantineEntries.length > 0 || root.pendingIntent)
            return true;
        const path = join(projectRoot, WORK_DIR, root.callId);
        try {
            if (lstatBig(path))
                rmdirSync(path);
            return false;
        }
        catch {
            return true;
        }
    });
}
export async function commitScratchRoot(store, created, childSessionId, parentSessionId) {
    const { project, callId, rootDev, rootIno } = created;
    let recorded = false;
    try {
        await store.update(project.root, (record) => {
            if (record.roots.length >= CLEANUP_LIMITS.maxRootsPerProject)
                record.roots = prune(record.roots, project.root);
            if (record.roots.length >= CLEANUP_LIMITS.maxRootsPerProject)
                return;
            record.roots.push({
                callId, projectId: project.projectId, canonicalProjectRoot: project.root, rootDev, rootIno,
                ...(childSessionId ? { childSessionId } : {}),
                ...(parentSessionId ? { parentSessionId } : {}),
                createdAt: Date.now(), state: "active", quarantineEntries: [],
            });
            recorded = true;
        });
        if (recorded && childSessionId)
            await store.bindChild(childSessionId, project.root);
    }
    catch {
        // Without a record the folder has no provenance, so cleanup only ever reports it.
    }
    if (!recorded) {
        try {
            rmdirSync(rootPath(created));
        }
        catch {
            // Already in use; it stays, unrecorded.
        }
    }
    return recorded;
}
/** Creates and records one scratch root in an existing project. */
export async function registerScratchRoot(store, input) {
    const created = createScratchFolder(planScratchRoot(resolveProjectTarget(input.workspaceRoot, input.projectId)));
    return created && (await commitScratchRoot(store, created, input.childSessionId)) ? created : undefined;
}
//# sourceMappingURL=cleanup-scratch-roots.js.map