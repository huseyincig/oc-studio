import { parseProjectPath } from "./asset-priority.js";
import { CampaignContinuity, verifyBackgroundClaimReceipt } from "./campaign-continuity.js";
import { MAX_FALLBACKS, detailLists, displayPath, restorableFallbacks, retiredFallback, text as cleanText, } from "./campaign-continuity-entry.js";
import { DELEGATE_TOOL_NAME, MCP_WARNING_PREFIX } from "./delegation.js";
import { findProjectReferences } from "./delegation-receipt.js";
import { adoptBackgroundWorker, bindChildToCall } from "./delegation-workers-model.js";
import { releaseBackgroundChild } from "./delegation-workers.js";
import { normalizeMcpEntries } from "./doctor/doctor-probes-env.js";
import { classifyFailure } from "./failure-classifier.js";
import { coalesced, createFileWriteLease } from "./file-write-lease.js";
import { registerModelFallbackHooks } from "./model-fallback-hooks.js";
import { modelKey } from "./model-fallback.js";
import { createResourceGate } from "./resource-gate.js";
import { resolveRootSessionId, resolveSessionWorkspaceRoot } from "./session-workspace.js";
import { createShellEnvGuard } from "./shell-env-guard.js";
import { parseModelRef } from "./variants.js";
import { sessionProbe } from "./watchdog/session-probe.js";
const MAX_TRACKED_SESSIONS = 1_000;
const CAMPAIGN_SLUG = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*/i;
const BROKEN_MCP = /^(?:failed|disconnected|error|needs[_-]auth|needs[_-]client[_-]registration)$/i;
/** The authoring servers a role cannot do its own work without. */
const REQUIRED_MCPS = {
    "art-director": ["oc-inkscape", "oc-gimp", "oc-krita"],
    "motion-designer": ["oc-krita"],
};
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
const text = (value) => (typeof value === "string" ? value : "");
/** The first dated campaign folder a delegation names, as a workspace-relative path. */
function campaignInPrompt(prompt, workspaceDir) {
    const root = `${workspaceDir.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
    for (const { channel, slug } of findProjectReferences(prompt.replace(/\\/g, "/").replaceAll(root, ""))) {
        const campaign = CAMPAIGN_SLUG.exec(slug)?.[0];
        if (campaign)
            return parseProjectPath(`${channel ? `${channel}/` : ""}projects/${campaign}`)?.projectRoot;
    }
    return undefined;
}
/** The campaign folder holding a produced file. */
function campaignOfFile(path, workspaceDir) {
    const segments = displayPath(path, workspaceDir).replace(/\\/g, "/").split("/");
    const parsed = parseProjectPath(segments.join("/"));
    return parsed && segments.length > parsed.prefixSegments ? parsed.projectRoot : undefined;
}
function remember(map, key, value) {
    map.delete(key);
    map.set(key, value);
    if (map.size > MAX_TRACKED_SESSIONS)
        map.delete(map.keys().next().value);
}
export function createStudioRuntime(options) {
    const { ctx, getConfig, effortState, cooldowns, signal, emitState } = options;
    let watchdog;
    let fallbacks;
    /** Child session to the root campaign that owns it. */
    const children = new Map();
    const startedAt = new Map();
    const brokenMcps = new Set();
    /** Same-provider swaps, kept apart from the controller's so they are never switched back. */
    const swapped = new Map();
    const gate = createResourceGate({
        hardware: options.hardware,
        signal,
        getStaticActive: options.getStaticActive,
        onWaitChange: (sessionID, waiting) => watchdog?.setResourceWait(sessionID, waiting),
        onChange: options.onGateChange,
    });
    const lease = createFileWriteLease({
        workspaceDir: options.workspaceDir,
        resolveWorkspaceDir: (sessionID) => resolveSessionWorkspaceRoot(ctx, sessionID, options.workspaceDir),
        onChange: coalesced(options.onGateChange),
    });
    const sessionDomain = ctx.session;
    const continuity = new CampaignContinuity({
        storage: options.storage,
        entry: () => sessionDomain.instructions?.entry,
    });
    const probe = sessionProbe(ctx);
    const rootOf = (sessionID) => children.get(sessionID) ?? sessionID;
    const refresh = (sessionID) => void emitState(sessionID).catch(() => undefined);
    /** A finished child keeps its switch in memory for reuse, but a reload must not revive it. */
    const retireFallback = (root, sessionID) => {
        void continuity.getRecord(root).then((record) => {
            const retired = retiredFallback(record, sessionID);
            return retired && continuity.setFallbackState(root, retired);
        });
    };
    const reconcile = async () => {
        await continuity.reconcileActiveWorkers(probe, {
            onReadoptedWorker: (worker, root) => {
                adoptBackgroundWorker(effortState, root, worker);
                gate.renewStaticChild(worker.childSessionID);
                // A reloaded worker in a silent phase sends no event that would enroll it.
                const data = { sessionID: worker.childSessionID, parentID: root, agent: worker.agent };
                void watchdog?.handleEvent({ type: "session.execution.started", data });
                refresh(root);
            },
            onSettledWorker: (worker, outcome, root) => {
                const childID = worker.childSessionID;
                remember(children, childID, root);
                // Its terminal event was lost with the stream; supervision must not nudge a finished child.
                const type = outcome === "completed" ? "session.execution.succeeded" : "session.execution.interrupted";
                void watchdog?.handleEvent({ type, data: { sessionID: childID } });
                gate.releaseStaticChild(childID);
                releaseBackgroundChild(effortState, childID, outcome, onWorkerChange);
                options.onChildSettled?.(childID, outcome);
                retireFallback(root, childID);
                children.delete(childID);
                refresh(root);
            },
        });
    };
    const restoreFallback = (root, saved) => {
        const { sessionID, agent, primaryModel, activeModel, reason, switchedAt, untilMs } = saved;
        if (!fallbacks || !sessionID || !agent || !primaryModel || !activeModel)
            return;
        if (sessionID !== root)
            remember(children, sessionID, root);
        const entry = {
            sessionID, agent, primaryRef: primaryModel, fallbackRef: activeModel,
            switchedAt: switchedAt ?? Date.now(), reason: (reason ?? "transient"),
        };
        const primary = parseModelRef(primaryModel);
        // Only a cross-provider fallback was switched by the plugin and may be switched back.
        if (primary?.providerID.toLowerCase() === parseModelRef(activeModel)?.providerID.toLowerCase()) {
            remember(swapped, sessionID, { entry, root });
        }
        else
            fallbacks.hydrateActiveFallback(entry);
        const remaining = (untilMs ?? 0) - Date.now();
        // Without this the reload would send the session straight back to a cooling primary.
        if (primary && remaining > 0)
            cooldowns.mark(modelKey(primary.providerID, primary.modelID), remaining, reason);
    };
    /** Restores retry budgets and known children before anything may overwrite them. */
    const hydrate = async () => {
        const roots = [];
        let sequence = 0;
        for (const rootSessionID of await continuity.activeRoots()) {
            const record = await continuity.getRecord(rootSessionID);
            if (!record)
                continue;
            for (const worker of record.activeWorkers)
                remember(children, worker.childSessionID, rootSessionID);
            const restorable = restorableFallbacks(record);
            for (const saved of restorable)
                restoreFallback(rootSessionID, saved);
            for (const { sessionID } of record.fallbacks ?? []) {
                if (sessionID && !restorable.some((item) => item.sessionID === sessionID))
                    retireFallback(rootSessionID, sessionID);
            }
            const interrupted = Object.entries(record.interruptStamps);
            sequence = Math.max(sequence, ...interrupted.map(([, stamp]) => stamp));
            roots.push({ rootSessionID, installed: true, interrupted });
        }
        watchdog?.hydrateRecovery({ sequence, roots });
    };
    let ready = Promise.resolve();
    const syncStamps = async (root) => {
        await ready;
        if (!watchdog || signal.aborted)
            return;
        const saved = watchdog.snapshotRecovery().roots.find((item) => item.rootSessionID === root);
        const next = new Map(saved?.interrupted ?? []);
        const record = await continuity.getRecord(root);
        for (const key of Object.keys(record?.interruptStamps ?? {})) {
            if (!next.has(key))
                await continuity.setInterruptStamp(root, key, undefined);
        }
        for (const [key, stamp] of next)
            await continuity.setInterruptStamp(root, key, stamp);
    };
    /** Records a running child once the worker detail names it. */
    const recordChild = (root, match) => {
        const detail = effortState.getWorkerDetails(root).find(match);
        const childSessionID = detail?.childSessionID;
        if (!detail || !childSessionID || detail.status !== "running" || children.has(childSessionID))
            return;
        remember(children, childSessionID, root);
        void continuity.workerStarted(root, {
            childSessionID,
            agent: detail.roleId,
            workerKey: detail.id,
            ...(detail.taskSummary ? { taskSummary: detail.taskSummary } : {}),
            ...(detail.startedAt ? { startedAt: detail.startedAt } : {}),
            ...(detail.councilId ? { councilId: detail.councilId } : {}),
        });
        // A review critiques a campaign's council; it must not replace it.
        if (detail.councilId && detail.seatRound !== "critique")
            void continuity.setCouncil(root, detail.councilId);
        // A reused child may still be on the switch that was retired when it last finished.
        const switched = activeFallbacks().find((item) => item.sessionID === childSessionID);
        if (switched)
            persistFallback(root, switched, true);
    };
    const onWorkerChange = (event) => {
        if (event.status === "running")
            recordChild(event.sessionID, (detail) => detail.id === event.workerId);
        return options.emitWorker(event);
    };
    const onChildBoundByCall = (parentID, callID, childID) => {
        options.onChildBound?.(parentID, callID, childID);
        if (!bindChildToCall(effortState, parentID, callID, childID))
            return;
        recordChild(parentID, (detail) => detail.childSessionID === childID);
    };
    const onWorkerCompleted = async (info) => {
        const { rootSessionID: root, childSessionID, agent, finalText, producedFiles, workerKey } = info;
        void syncStamps(root);
        const workspaceDir = await resolveSessionWorkspaceRoot(ctx, root, options.workspaceDir);
        const receipt = await verifyBackgroundClaimReceipt({
            finalText, workspaceDir, agent, producedFiles, roles: getConfig().roles,
        });
        const { verifiedPaths, missingPaths } = receipt;
        if (signal.aborted || (verifiedPaths.length === 0 && missingPaths.length === 0))
            return;
        const base = { roleId: agent, ...(workerKey ? { workerId: workerKey } : {}) };
        for (const { path } of verifiedPaths) {
            const name = path.slice(path.lastIndexOf("/") + 1) || path;
            effortState.recordActivity(root, { ...base, kind: "export", label: `Produced ${name}`, path, status: "completed" });
        }
        if (missingPaths.length > 0) {
            const shown = missingPaths.map((path) => displayPath(path, workspaceDir)).join(", ");
            const label = `Claimed files missing from ${agent} (${childSessionID}): ${shown}`;
            console.warn(`[oc-studio] ${label}`);
            effortState.recordActivity(root, { ...base, kind: "qa", label, status: "warning" });
        }
        // Advisory only: nothing is delegated for it.
        const reviewed = (await continuity.getRecord(root))?.verifiedDeliverables ?? [];
        const unchecked = agent === "brand-guardian" ? [] : verifiedPaths.filter((item) => !reviewed.some((done) => done.agent === "brand-guardian" && done.path === item.path && done.sizeBytes === item.sizeBytes));
        if (unchecked.length > 0) {
            const label = `No brand-guardian QA yet for ${unchecked.length} file(s) from ${agent}`;
            effortState.recordActivity(root, { ...base, kind: "qa", label, status: "pending" });
        }
        await continuity.addVerifiedDeliverables(root, verifiedPaths.map((item) => ({ ...item, agent })));
        const project = verifiedPaths.map((item) => campaignOfFile(item.path, workspaceDir)).find(Boolean);
        if (project)
            await continuity.setActiveProject(root, project);
        refresh(root);
    };
    const onWorkerInterrupted = (info) => {
        const { rootSessionID: root, childSessionID, agent, reason, producedFiles, workerKey } = info;
        if (!children.has(childSessionID)) {
            remember(children, childSessionID, root);
            void continuity.workerStarted(root, { childSessionID, agent, workerKey: workerKey ?? agent });
        }
        void continuity.workerInterrupted(root, childSessionID, reason, producedFiles);
        void syncStamps(root);
    };
    const onTerminalSession = (sessionID, status, event) => {
        const began = startedAt.get(sessionID);
        startedAt.delete(sessionID);
        const model = watchdog?.getSessionUsage(sessionID)?.lastModel;
        // Without the start time an old success could clear a newer cooldown.
        if (status === "completed" && model && began !== undefined) {
            fallbacks?.onSessionModelSuccess(sessionID, model, began);
        }
        const root = children.get(sessionID);
        if (root !== undefined) {
            children.delete(sessionID);
            retireFallback(root, sessionID);
            void (status === "completed"
                ? continuity.workerSettled(root, sessionID)
                : continuity.workerInterrupted(root, sessionID, status));
            void syncStamps(root);
            return;
        }
        if (status === "completed") {
            void continuity.clearDirectorFailure(sessionID, began);
        }
        else if (status === "failed") {
            const failure = classifyFailure(isRecord(event.data) ? event.data.error : undefined);
            // An untracked child is not the Director; a turn started meanwhile supersedes the failure.
            void resolveRootSessionId(ctx, sessionID).then((owner) => owner === sessionID && !startedAt.has(sessionID)
                ? continuity.recordDirectorFailure(sessionID, failure)
                : undefined);
        }
        void syncStamps(sessionID);
    };
    const onSessionDeleted = (sessionID) => {
        const root = children.get(sessionID);
        children.delete(sessionID);
        startedAt.delete(sessionID);
        swapped.delete(sessionID);
        if (root !== undefined) {
            retireFallback(root, sessionID);
            void continuity.workerInterrupted(root, sessionID, "session deleted");
        }
        void continuity.forgetSession(sessionID);
    };
    const untilOf = (entry) => {
        const primary = parseModelRef(entry.primaryRef);
        const key = primary && modelKey(primary.providerID, primary.modelID);
        return cooldowns.snapshot().find((item) => item.model === key)?.untilMs;
    };
    const stateOfFallback = (entry, active) => {
        const untilMs = active ? untilOf(entry) : undefined;
        return {
            active,
            primaryModel: entry.primaryRef,
            activeModel: active ? entry.fallbackRef : entry.primaryRef,
            reason: entry.reason,
            ...(untilMs !== undefined ? { untilMs } : {}),
        };
    };
    const persistFallback = (root, entry, active) => {
        const { sessionID, agent, switchedAt } = entry;
        void continuity.setFallbackState(root, { ...stateOfFallback(entry, active), sessionID, agent, switchedAt });
    };
    const onFallbackChange = (change) => {
        const root = rootOf(change.sessionID);
        const { agent } = change;
        persistFallback(root, change, change.active);
        if (change.active) {
            const label = cleanText(`${agent}: ${change.primaryRef} -> ${change.fallbackRef}`);
            effortState.recordActivity(root, { kind: "fallback", label, roleId: agent, status: "fallback" });
        }
        refresh(root);
    };
    const onSameProviderFallback = (entry) => {
        remember(swapped, entry.sessionID, { entry, root: rootOf(entry.sessionID) });
        onFallbackChange({ ...entry, active: true });
    };
    /** The session moved to another role or model, so its recorded swap no longer describes it. */
    const onPrimaryRequest = (sessionID, agent, primaryKey) => {
        const tracked = swapped.get(sessionID);
        if (!tracked)
            return false;
        const primary = parseModelRef(tracked.entry.primaryRef);
        if (tracked.entry.agent === agent && primary && modelKey(primary.providerID, primary.modelID) === primaryKey) {
            return false;
        }
        swapped.delete(sessionID);
        // The stored root, because a finished child is no longer filed under it.
        persistFallback(tracked.root, tracked.entry, false);
        refresh(tracked.root);
        return true;
    };
    /** A same-provider swap ends by itself once its primary stops cooling. */
    const activeFallbacks = () => {
        const switched = fallbacks?.getActiveFallbacks() ?? [];
        const all = [...switched];
        for (const { entry, root } of [...swapped.values()]) {
            if (untilOf(entry) !== undefined) {
                if (!switched.some((item) => item.sessionID === entry.sessionID))
                    all.push(entry);
                continue;
            }
            swapped.delete(entry.sessionID);
            // A finished child's switch is already retired, and it is no longer filed under its root.
            if (root === entry.sessionID || children.has(entry.sessionID))
                onFallbackChange({ ...entry, active: false });
        }
        return all;
    };
    const getFallbackStatus = (sessionID) => {
        const all = activeFallbacks();
        const entry = all.find((item) => item.sessionID === sessionID) ?? all.find((item) => rootOf(item.sessionID) === sessionID);
        const now = Date.now();
        const coolingModels = cooldowns.snapshot().filter((item) => item.untilMs > now);
        if (!entry && coolingModels.length === 0)
            return undefined;
        // The session's own switch comes first, then its newest children, so the cap never hides it.
        const own = (item) => Number(item.sessionID === sessionID);
        const switches = all
            .filter((item) => rootOf(item.sessionID) === sessionID || own(item))
            .sort((a, b) => own(b) - own(a) || b.switchedAt - a.switchedAt)
            .slice(0, MAX_FALLBACKS)
            .map((item) => {
            const { active: _active, ...shown } = stateOfFallback(item, true);
            return { sessionID: item.sessionID, agent: item.agent, ...shown, switchedAt: item.switchedAt };
        });
        return {
            // Once the primary has cooled down, the next request goes back to it.
            ...(entry ? stateOfFallback(entry, untilOf(entry) !== undefined) : { active: false }),
            ...(coolingModels.length ? { coolingModels } : {}),
            ...(switches.length ? { fallbacks: switches } : {}),
        };
    };
    const getContinuitySnapshot = async (sessionID, resolvedDir) => {
        const snapshot = await continuity.getSnapshot(sessionID);
        if (!snapshot)
            return undefined;
        const councilId = (await continuity.getRecord(sessionID))?.councilId;
        const workspaceDir = resolvedDir ?? (await resolveSessionWorkspaceRoot(ctx, sessionID, options.workspaceDir));
        const lists = detailLists(snapshot, (path) => displayPath(path, workspaceDir));
        return { ...snapshot, ...lists, ...(councilId ? { councilId } : {}) };
    };
    let mcpRead = 0;
    const refreshMcps = async () => {
        const mcp = ctx.mcp;
        if (typeof mcp?.list !== "function")
            return;
        const read = ++mcpRead;
        try {
            const entries = normalizeMcpEntries(await mcp.list());
            if (read !== mcpRead)
                return;
            brokenMcps.clear();
            for (const { name, status } of entries) {
                if (name.startsWith("oc-") && BROKEN_MCP.test(status.trim()))
                    brokenMcps.add(name);
            }
        }
        catch {
            // The warning is advisory; keep the last known state.
        }
    };
    const warnBrokenMcps = (input) => {
        const missing = (REQUIRED_MCPS[text(input.agent).trim()] ?? []).filter((name) => brokenMcps.has(name));
        if (missing.length === 0)
            return;
        input.prompt = `${text(input.prompt)}\n\n${MCP_WARNING_PREFIX}${missing.join(", ")}.`;
    };
    /** Runs on a delegation that is about to launch or steer a child. */
    const onDelegated = async (event) => {
        if (!isRecord(event.input))
            return;
        const input = event.input;
        // An `oc_delegate` call that kept its name and names a child is a steer.
        if (event.tool === DELEGATE_TOOL_NAME && input.sessionID)
            return warnBrokenMcps(input);
        if (event.tool !== "subagent")
            return;
        const prompt = text(input.prompt);
        if (/projects[\\/]/.test(prompt)) {
            const workspaceDir = await resolveSessionWorkspaceRoot(ctx, event.sessionID, options.workspaceDir);
            const project = campaignInPrompt(prompt, workspaceDir);
            if (project)
                void continuity.setActiveProject(event.sessionID, project);
        }
        if (input.sessionID)
            recordChild(event.sessionID, (d) => d.childSessionID === input.sessionID);
        warnBrokenMcps(input);
    };
    const acquireLease = lease.wrapBefore(async () => undefined);
    const releaseSlot = gate.wrapAfter(async () => undefined);
    return {
        onWorkerChange,
        leaseTouches: (directory) => lease.touches(directory),
        wrapBefore: (base) => {
            const admit = gate.wrapBefore(async (event) => {
                await base(event);
                await onDelegated(event);
            });
            // The lease is taken last, so it is not held while a call queues at the resource gate.
            return async (event) => {
                try {
                    await admit(event);
                    try {
                        await acquireLease(event);
                    }
                    catch (error) {
                        // A refused call never runs, so it must not keep the slot it was just given.
                        await releaseSlot({ ...event, status: "error" });
                        throw error;
                    }
                }
                catch (error) {
                    options.onLaunchRefused?.(event);
                    throw error;
                }
            };
        },
        wrapAfter: (base) => lease.wrapAfter(gate.wrapAfter(async (event) => {
            await base(event);
            for (const detail of effortState.getWorkerDetails(event.sessionID)) {
                recordChild(event.sessionID, (item) => item.id === detail.id);
            }
        })),
        async registerHooks(delegation, handles) {
            fallbacks = await registerModelFallbackHooks(ctx.session, {
                ...delegation,
                onSameProviderFallback,
                onPrimaryRequest,
                onFallbackChange: (change) => {
                    if (change.active)
                        swapped.delete(change.sessionID);
                    onFallbackChange(change);
                },
            }, handles);
            const shell = ctx.shell;
            if (shell?.hook)
                handles.push(await shell.hook("create.before", createShellEnvGuard()));
            try {
                handles.push(await ctx.session.hook("experimental.idle", async (event) => {
                    gate.reconcileIdle(event.sessionID, event.background);
                    if (event.background.length > 0)
                        return;
                    // Housekeeping only: it must never fail the host's execution.
                    await options.onIdle?.(event.sessionID).catch(() => undefined);
                }));
            }
            catch {
                // Older hosts lack the hook; leases still expire on their own.
            }
        },
        handlerOptions: {
            getResourceGateSnapshot: () => {
                const activeWrites = lease.snapshot();
                return { ...gate.snapshot(), ...(activeWrites.length ? { activeWrites } : {}) };
            },
            getSessionUsage: (sessionID) => watchdog?.getSessionUsage(sessionID),
            getSessionLoadedSkills: (sessionID) => watchdog?.getSessionLoadedSkills(sessionID),
            getFallbackStatus,
            getContinuitySnapshot,
        },
        watchdogOptions: {
            onChildBoundByCall,
            onWorkerCompleted: (info) => void onWorkerCompleted(info).catch(() => undefined),
            onWorkerInterrupted,
            preserveRecoveryEntries: true,
        },
        lifecycleOptions: {
            onEvent: (event) => {
                gate.handleEvent(event);
                lease.handleEvent(event);
            },
            onReconnect: () => {
                gate.onReconnect();
                // Status changes sent while the stream was down are lost.
                void refreshMcps();
                void reconcile().catch(() => undefined);
            },
            onChildBoundByCall,
            onExecutionStarted: (sessionID) => {
                remember(startedAt, sessionID, Date.now());
                if (!children.has(sessionID))
                    void continuity.clearDirectorFailure(sessionID);
            },
            onTerminalSession,
            onSessionDeleted,
        },
        refreshMcps,
        /** Startup recovery; runs in the background so setup never waits on it. */
        start(supervisor) {
            watchdog = supervisor;
            // A server that failed before the subscription never sends a status change.
            void refreshMcps();
            ready = hydrate().catch(() => undefined);
            void ready.then(reconcile).catch(() => undefined);
        },
        async dispose() {
            gate.dispose();
            lease.dispose();
            await effortState.flushActivity();
            await continuity.dispose({ preserveEntries: true });
        },
    };
}
//# sourceMappingURL=studio-runtime-wiring.js.map