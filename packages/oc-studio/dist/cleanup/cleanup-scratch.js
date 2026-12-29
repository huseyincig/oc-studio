/** Creates the plugin-owned `.oc-work/<callId>/` folders and follows the worker using each. */
import { randomBytes } from "node:crypto";
import { mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { findProjectReferences } from "../delegation-receipt.js";
import { ensureDirChain, lstatBig, resolveProjectTarget, resolveStrictCleanupWorkspaceRoot, } from "./cleanup-paths.js";
import { CLEANUP_LIMITS, WORK_DIR } from "./cleanup-types.js";
const MAX_TRACKED = 512;
const SCRATCH_PATH = /\.oc-work\/(call-[a-f0-9]{16})\//g;
/** The folder assigned by this launch: the line is appended last. */
export const assignedScratchId = (prompt) => [...prompt.matchAll(SCRATCH_PATH)].at(-1)?.[1];
export function planScratchRoot(project) {
    const callId = `call-${randomBytes(8).toString("hex")}`;
    return {
        project,
        callId,
        line: `[oc-studio] Temporary and intermediate files (never deliverables) go only in ${project.relative}/${WORK_DIR}/${callId}/.`,
    };
}
const rootPath = (scratch) => join(scratch.project.root, WORK_DIR, scratch.callId);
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
export async function commitScratchRoot(store, created, childSessionId) {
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
export function createScratchTracker(options) {
    const { store, ctx } = options;
    const calls = new Map();
    /** Children that already ended, for one that finishes before its call returns. */
    const ended = new Set();
    let chain = Promise.resolve();
    const serial = (task) => {
        chain = chain.then(task).catch(() => undefined);
        return chain;
    };
    const keyOf = (parent, callID) => JSON.stringify([parent, callID]);
    const setState = async (projectRoot, matches, state) => {
        const current = await store.read(projectRoot);
        if (current.status !== "ok" || !current.record.roots.some((root) => matches(root) && root.state !== state))
            return;
        await store.update(projectRoot, (record) => {
            for (const root of record.roots)
                if (matches(root))
                    root.state = state;
        });
    };
    const childChanged = (childID, state) => serial(async () => {
        const project = await store.childProject(childID);
        if (project)
            await setState(project, (root) => root.childSessionId === childID, state);
    });
    const hooks = {
        async prepare(parentSessionId, prompt) {
            try {
                if (!/projects[\\/]/.test(prompt))
                    return undefined;
                const workspaceRoot = await resolveStrictCleanupWorkspaceRoot(ctx, parentSessionId, options.host);
                const text = prompt.replace(/\\/g, "/").replaceAll(`${workspaceRoot.replace(/\\/g, "/")}/`, "");
                const ids = new Set(findProjectReferences(text).filter((ref) => !ref.unanchored).map((ref) => ref.id));
                const projects = [...ids].flatMap((id) => {
                    try {
                        return [resolveProjectTarget(workspaceRoot, id)];
                    }
                    catch {
                        return [];
                    }
                });
                if (projects.length !== 1)
                    return undefined;
                if ((await store.read(projects[0].root)).status === "corrupt")
                    return undefined;
                return planScratchRoot(projects[0]);
            }
            catch {
                return undefined;
            }
        },
        create: createScratchFolder,
        async commit(created, parentSessionId, hostCallId, childSessionId) {
            if (childSessionId)
                ended.delete(childSessionId);
            const recorded = await commitScratchRoot(store, created, childSessionId);
            if (recorded) {
                const key = keyOf(parentSessionId, hostCallId);
                calls.set(key, [...(calls.get(key) ?? []), created]);
                if (calls.size > MAX_TRACKED)
                    calls.delete(calls.keys().next().value);
            }
            return recorded;
        },
        settle(parentSessionId, hostCallId, { prompt, childSessionId, running }) {
            return serial(async () => {
                const key = keyOf(parentSessionId, hostCallId);
                const list = calls.get(key) ?? [];
                // When calls share an ID, the assignment has to name the folder.
                const scratch = list.length === 1 ? list[0] : list.find((item) => prompt.includes(item.callId));
                if (!scratch)
                    return;
                const own = (root) => root.callId === scratch.callId;
                if (childSessionId) {
                    await store.update(scratch.project.root, (record) => {
                        for (const root of record.roots)
                            if (own(root))
                                root.childSessionId = childSessionId;
                    });
                    await store.bindChild(childSessionId, scratch.project.root);
                }
                if (!running || (childSessionId && ended.has(childSessionId))) {
                    await setState(scratch.project.root, own, "terminal");
                }
                const rest = list.filter((item) => item !== scratch);
                if (rest.length > 0)
                    calls.set(key, rest);
                else
                    calls.delete(key);
            });
        },
    };
    /** What a root nobody live owns becomes; undefined keeps it active. */
    const staleState = async (root) => {
        if (!root.childSessionId || !options.probe)
            return "orphaned";
        try {
            const child = await options.probe(root.childSessionId);
            if (!child || child.deleted)
                return "orphaned";
            if (child.active)
                return undefined;
            return child.status || child.active === false ? "terminal" : "orphaned";
        }
        catch {
            return undefined;
        }
    };
    /** Rolls back the folder of a launch that was refused, so no worker will ever use it. */
    const abandon = (callId) => {
        for (const [key, list] of calls) {
            const scratch = list.find((item) => item.callId === callId);
            if (!scratch)
                continue;
            const rest = list.filter((item) => item !== scratch);
            if (rest.length > 0)
                calls.set(key, rest);
            else
                calls.delete(key);
            return serial(async () => {
                let removed = true;
                try {
                    rmdirSync(rootPath(scratch));
                }
                catch (error) {
                    removed = error.code === "ENOENT";
                }
                await store.update(scratch.project.root, (record) => {
                    if (removed)
                        record.roots = record.roots.filter((root) => root.callId !== callId);
                    else
                        for (const root of record.roots)
                            if (root.callId === callId)
                                root.state = "orphaned";
                });
            });
        }
        return Promise.resolve();
    };
    return {
        ...hooks,
        abandon,
        /** `abandon` for a refused call, found through the input the delegation hook rewrote. */
        abandonRefused(input) {
            const prompt = input?.prompt;
            const callId = typeof prompt === "string" ? assignedScratchId(prompt) : undefined;
            return callId ? abandon(callId) : Promise.resolve();
        },
        /** Records the child as soon as it is known, so a restart can still settle it. */
        bindCall(parentSessionId, hostCallId, childSessionId) {
            return serial(async () => {
                const list = calls.get(keyOf(parentSessionId, hostCallId));
                // Calls sharing an ID cannot be told apart here; their return binds them.
                if (list?.length !== 1)
                    return;
                const { project, callId } = list[0];
                await store.update(project.root, (record) => {
                    for (const root of record.roots)
                        if (root.callId === callId)
                            root.childSessionId = childSessionId;
                });
                await store.bindChild(childSessionId, project.root);
                if (ended.has(childSessionId))
                    await setState(project.root, (root) => root.callId === callId, "terminal");
            });
        },
        /** Call only while no delegated worker is live in this process. */
        settleStale(projectRoot) {
            return serial(async () => {
                const current = await store.read(projectRoot);
                if (current.status !== "ok")
                    return;
                const next = new Map();
                for (const root of current.record.roots) {
                    if (root.state !== "active")
                        continue;
                    const state = await staleState(root);
                    if (state)
                        next.set(root.callId, state);
                }
                if (next.size === 0)
                    return;
                await store.update(projectRoot, (record) => {
                    for (const root of record.roots)
                        root.state = next.get(root.callId) ?? root.state;
                });
            });
        },
        childStarted(childID) {
            ended.delete(childID);
            return childChanged(childID, "active");
        },
        childEnded(childID) {
            ended.add(childID);
            if (ended.size > MAX_TRACKED)
                ended.delete(ended.values().next().value);
            return childChanged(childID, "terminal");
        },
    };
}
//# sourceMappingURL=cleanup-scratch.js.map