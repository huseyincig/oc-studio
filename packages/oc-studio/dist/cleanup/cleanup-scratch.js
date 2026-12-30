/** Follows the worker using each plugin-owned `.oc-work/<callId>/` folder. */
import { rmdirSync } from "node:fs";
import { findProjectReferences } from "../delegation-receipt.js";
import { planProjectTarget, resolveStrictCleanupWorkspaceRoot } from "./cleanup-paths.js";
import { commitScratchRoot, createScratchFolder, planScratchRoot, removeEmptyParents, rootPath, } from "./cleanup-scratch-roots.js";
import { endedUnsuccessfully } from "./cleanup-types.js";
export { commitScratchRoot, createScratchFolder, planScratchRoot, registerScratchRoot, } from "./cleanup-scratch-roots.js";
const MAX_TRACKED = 512;
const SCRATCH_PATH = /\.oc-work\/(call-[a-f0-9]{16})\//g;
/** The folder assigned by this launch: the line is appended last. */
export const assignedScratchId = (prompt) => [...prompt.matchAll(SCRATCH_PATH)].at(-1)?.[1];
/** Whether a reference may name a folder to create, rather than a file or a template fragment. */
const namesNewFolder = ({ slug, nextChar }) => !/YYYY|\$/.test(slug) && !/^[<{[*]/.test(nextChar) && (nextChar === "/" || !/\.[a-z0-9]{1,8}$/i.test(slug));
/** Host statuses that say how a child ended; anything else proves nothing. */
const REPORTED_OUTCOMES = new Map([
    ["completed", "completed"], ["succeeded", "completed"],
    ["failed", "failed"], ["error", "failed"],
    ["interrupted", "interrupted"], ["cancelled", "interrupted"], ["aborted", "interrupted"],
]);
export function createScratchTracker(options) {
    const { store, ctx } = options;
    const calls = new Map();
    /** Children that already ended, and how, for one that finishes before its call returns. */
    const ended = new Map();
    /** Projects each launching session put scratch in, for project-close cleanup. */
    const projectsBySession = new Map();
    const remember = (sessionID, { root, workspaceRoot, projectId }) => {
        const projects = projectsBySession.get(sessionID) ?? new Map();
        projectsBySession.delete(sessionID);
        projectsBySession.set(sessionID, projects.set(root, { workspaceRoot, projectId }));
        if (projects.size > MAX_TRACKED)
            projects.delete(projects.keys().next().value);
        if (projectsBySession.size > MAX_TRACKED)
            projectsBySession.delete(projectsBySession.keys().next().value);
    };
    let chain = Promise.resolve();
    const serial = (task) => {
        chain = chain.then(task).catch(() => undefined);
        return chain;
    };
    const keyOf = (parent, callID) => JSON.stringify([parent, callID]);
    /**
     * A running worker has no outcome; an end nobody described keeps whatever was recorded.
     * Orphaned, failed and interrupted roots are sealed and never change again.
     */
    const setState = async (projectRoot, matches, state, outcome) => {
        const next = (root) => (state === "active" ? undefined : (outcome ?? root.childOutcome));
        const differs = (root) => matches(root) && root.state !== "orphaned" && !endedUnsuccessfully(root)
            && (root.state !== state || root.childOutcome !== next(root));
        const current = await store.read(projectRoot);
        if (current.status !== "ok" || !current.record.roots.some(differs))
            return;
        await store.update(projectRoot, (record) => {
            for (const root of record.roots.filter(differs)) {
                const recorded = next(root);
                root.state = state;
                if (recorded)
                    root.childOutcome = recorded;
                else
                    delete root.childOutcome;
            }
        });
    };
    const childChanged = (childID, state, outcome) => serial(async () => {
        const project = await store.childProject(childID);
        if (project)
            await setState(project, (root) => root.childSessionId === childID, state, outcome);
    });
    const hooks = {
        async prepare(parentSessionId, prompt) {
            try {
                if (!/projects[\\/]/.test(prompt))
                    return undefined;
                const workspaceRoot = await resolveStrictCleanupWorkspaceRoot(ctx, parentSessionId, options.host);
                const text = prompt.replace(/\\/g, "/").replaceAll(`${workspaceRoot.replace(/\\/g, "/")}/`, "");
                const references = findProjectReferences(text).filter((ref) => !ref.unanchored);
                const ids = new Set(references.map((ref) => ref.id));
                const creatable = new Set(references.filter(namesNewFolder).map((ref) => ref.id));
                const planned = [...ids].flatMap((id) => {
                    try {
                        const project = planProjectTarget(workspaceRoot, id);
                        return project.ino || creatable.has(id) ? [project] : [];
                    }
                    catch {
                        return [];
                    }
                });
                // A missing project mentioned beside an existing one must not make the assignment ambiguous.
                const existing = planned.filter((project) => project.ino);
                const projects = existing.length > 0 ? existing : planned;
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
            const recorded = await commitScratchRoot(store, created, childSessionId, parentSessionId);
            if (recorded) {
                remember(parentSessionId, created.project);
                const key = keyOf(parentSessionId, hostCallId);
                calls.set(key, [...(calls.get(key) ?? []), created]);
                if (calls.size > MAX_TRACKED)
                    calls.delete(calls.keys().next().value);
            }
            return recorded;
        },
        settle(parentSessionId, hostCallId, { prompt, childSessionId, running, outcome }) {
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
                const seen = childSessionId ? ended.get(childSessionId) : undefined;
                if (!running) {
                    const failed = seen && seen !== "completed" ? seen : (outcome ?? "completed");
                    await setState(scratch.project.root, own, "terminal", failed);
                }
                else if (childSessionId && ended.has(childSessionId)) {
                    await setState(scratch.project.root, own, "terminal", seen);
                }
                const rest = list.filter((item) => item !== scratch);
                if (rest.length > 0)
                    calls.set(key, rest);
                else
                    calls.delete(key);
            });
        },
        sealChild: (childID) => sealChild(childID),
    };
    /** What a root nobody live owns becomes; undefined keeps it active. */
    const staleState = async (root) => {
        const orphaned = { state: "orphaned" };
        if (!root.childSessionId || !options.probe)
            return orphaned;
        try {
            const child = await options.probe(root.childSessionId);
            if (!child || child.deleted)
                return orphaned;
            if (child.active)
                return undefined;
            const outcome = REPORTED_OUTCOMES.get(child.status ?? "");
            return outcome ? { state: "terminal", outcome } : orphaned;
        }
        catch {
            return undefined;
        }
    };
    const sealChild = (childID) => serial(async () => {
        const project = await store.childProject(childID);
        if (!project)
            return;
        const unfinished = (root) => root.childSessionId === childID
            && root.state !== "orphaned" && !(root.state === "terminal" && root.childOutcome === "completed");
        const current = await store.read(project);
        if (current.status !== "ok" || !current.record.roots.some(unfinished))
            return;
        await store.update(project, (record) => {
            for (const root of record.roots.filter(unfinished))
                root.state = "orphaned";
        });
    });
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
                if (removed)
                    removeEmptyParents(scratch);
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
        sessionProjects: (sessionID) => [...(projectsBySession.get(sessionID)?.values() ?? [])],
        forgetSession(sessionID) {
            projectsBySession.delete(sessionID);
        },
        /** Resolves once every state change queued so far is stored. */
        flush: () => chain,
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
                if (ended.has(childSessionId)) {
                    await setState(project.root, (root) => root.callId === callId, "terminal", ended.get(childSessionId));
                }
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
                    const settled = await staleState(root);
                    if (settled)
                        next.set(root.callId, settled);
                }
                if (next.size === 0)
                    return;
                await store.update(projectRoot, (record) => {
                    for (const root of record.roots) {
                        const settled = next.get(root.callId);
                        if (!settled)
                            continue;
                        root.state = settled.state;
                        if (settled.outcome)
                            root.childOutcome = settled.outcome;
                    }
                });
            });
        },
        /** A deleted session never reports how it ended, so its unfinished folders become report-only. */
        childDeleted(childID) {
            // Also covers a root that is only bound to this child after the deletion.
            ended.set(childID, "interrupted");
            if (ended.size > MAX_TRACKED)
                ended.delete(ended.keys().next().value);
            return sealChild(childID);
        },
        childStarted(childID) {
            ended.delete(childID);
            return childChanged(childID, "active");
        },
        childEnded(childID, outcome) {
            ended.set(childID, outcome ?? ended.get(childID));
            if (ended.size > MAX_TRACKED)
                ended.delete(ended.keys().next().value);
            return childChanged(childID, "terminal", outcome);
        },
    };
}
//# sourceMappingURL=cleanup-scratch.js.map