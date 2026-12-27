/** Layer 1: worker key resolution and detail/activity telemetry. */
import { CREATIVE_LAB_SEAT_ID } from "../creative-lab-config.js";
import { bareModelKey } from "../creative-lab-models.js";
import { createWorkerKey } from "../delegation-workers-model.js";
import { MAX_CHILD_CALL_BINDINGS, WORKER_DETAIL_EMIT_INTERVAL_MS } from "./types.js";
import { iso, safeCall } from "./util.js";
export function recordWatchdogActivity(rt, state, label, now) {
    const workerId = state.workerKey ?? state.fallbackWorkerKey;
    safeCall(() => rt.effortState?.recordActivity?.(state.rootSessionID, {
        kind: "delegation",
        label,
        ...(workerId ? { workerId } : {}),
        roleId: state.agent,
        status: state.health,
        timestamp: iso(now),
    }));
}
export function retireFallbackDetail(rt, state, status = "superseded") {
    const fallback = state.fallbackWorkerKey;
    const root = state.fallbackDetailRootSessionID ?? state.rootSessionID;
    if (!fallback)
        return;
    if (fallback !== state.workerKey) {
        const stall = state.interrupted && state.stallReason
            ? { health: state.health, stallReason: state.stallReason }
            : {};
        const failure = state.failureClass ? { failureClass: state.failureClass } : {};
        safeCall(() => rt.effortState?.removeWorkerDetail?.(root, fallback, { status, ...stall, ...failure }));
    }
    state.fallbackWorkerKey = undefined;
    state.fallbackDetailRootSessionID = undefined;
}
/** Records which child one parent tool call owns, as reported by `tool.progress`. */
export function bindChildByCall(rt, parentSessionID, callID, childSessionID) {
    if (!childSessionID.startsWith("ses_") || childSessionID.startsWith("ses_aut_"))
        return;
    if (childSessionID === parentSessionID)
        return;
    const meta = rt.sessionMeta.get(childSessionID);
    if (meta?.deleted || (meta?.parentID && meta.parentID !== parentSessionID))
        return;
    const bindings = rt.childCallBindings;
    const previous = bindings.get(childSessionID);
    if (previous?.parentSessionID === parentSessionID && previous.callID === callID)
        return;
    bindings.delete(childSessionID);
    bindings.set(childSessionID, { parentSessionID, callID });
    if (bindings.size > MAX_CHILD_CALL_BINDINGS)
        bindings.delete(bindings.keys().next().value);
    safeCall(() => rt.onChildBoundByCall?.(parentSessionID, callID, childSessionID));
    const state = rt.workers.get(childSessionID);
    if (state)
        publishDetail(rt, state, true);
}
/**
 * The tracked worker the host's own call binding points at. Code Mode children
 * share one call ID, which then identifies nothing.
 */
function exactCallKey(rt, state, details) {
    const binding = rt.childCallBindings.get(state.childID);
    if (!binding)
        return undefined;
    for (const [child, other] of rt.childCallBindings) {
        if (child !== state.childID &&
            other.callID === binding.callID &&
            other.parentSessionID === binding.parentSessionID) {
            return undefined;
        }
    }
    const matches = details.filter((detail) => detail.id !== state.fallbackWorkerKey && detail.id.endsWith(`:${binding.callID}`));
    return matches.length === 1 ? matches[0].id : undefined;
}
/** True when the host bound this worker's call to some other child. */
function claimedByOtherChild(rt, state, workerKey) {
    for (const [child, binding] of rt.childCallBindings) {
        if (child !== state.childID && workerKey.endsWith(`:${binding.callID}`))
            return true;
    }
    return false;
}
/**
 * Parallel same-role workers are never paired by order: a child that cannot be
 * identified exactly reports under its own provisional key until it can.
 */
function resolveWorkerKey(rt, state) {
    const effort = rt.effortState;
    const details = effort?.getWorkerDetails?.(state.rootSessionID) ?? [];
    const explicit = effort?.getExplicitWorkers?.(state.rootSessionID);
    const active = explicit ?? effort?.getActiveWorkers?.(state.rootSessionID) ?? [];
    let trackerKey = exactCallKey(rt, state, details);
    if (trackerKey) {
        // The host's binding overrides an earlier, weaker match held by another row.
        for (const detail of details) {
            if (detail.id === trackerKey || detail.id === state.fallbackWorkerKey)
                continue;
            if (detail.childSessionID !== state.childID)
                continue;
            const { childSessionID: _stale, ...unbound } = detail;
            safeCall(() => effort?.upsertWorkerDetail?.(state.rootSessionID, unbound));
        }
    }
    if (!trackerKey && state.workerKey) {
        const existing = details.find((detail) => detail.id === state.workerKey);
        if (existing && (!existing.childSessionID || existing.childSessionID === state.childID)) {
            trackerKey = existing.id;
        }
        else {
            state.workerKey = undefined;
        }
    }
    if (!trackerKey) {
        const exact = details.find((detail) => detail.childSessionID === state.childID && detail.id !== state.fallbackWorkerKey);
        if (exact) {
            trackerKey = exact.id;
            if ((!state.agent || state.agent === "subagent") && exact.roleId) {
                state.agent = exact.roleId;
            }
        }
    }
    if (!trackerKey) {
        // A derived list also holds the provisional row, which identifies no tracked worker.
        const activeMatch = active.find((id) => (explicit !== undefined || id !== state.fallbackWorkerKey) && id.endsWith(`:${state.childID}`));
        if (activeMatch)
            trackerKey = activeMatch;
    }
    if (!trackerKey) {
        const unresolved = details.filter((detail) => !detail.childSessionID &&
            detail.id !== state.fallbackWorkerKey &&
            !claimedByOtherChild(rt, state, detail.id));
        let sameRole = unresolved.filter((detail) => detail.roleId === state.agent);
        // Parallel council seats share one role; the child's model identifies its worker.
        if (sameRole.length > 1 && state.agent === CREATIVE_LAB_SEAT_ID && state.model) {
            const sameModel = sameRole.filter((detail) => bareModelKey(detail.model ?? "") === state.model);
            if (sameModel.length === 1)
                sameRole = sameModel;
        }
        const anonymous = !state.agent || state.agent === "subagent";
        if (sameRole.length === 1) {
            trackerKey = sameRole[0].id;
        }
        else if (anonymous && unresolved.length === 1) {
            const match = unresolved[0];
            trackerKey = match.id;
            if (match.roleId)
                state.agent = match.roleId;
        }
        else {
            // Task summaries are capped at 200 characters when the call is tracked.
            const title = state.title?.trim().slice(0, 200).trim();
            const pool = sameRole.length > 1 ? sameRole : anonymous ? unresolved : [];
            const sameTitle = title ? pool.filter((detail) => detail.taskSummary === title) : [];
            if (sameTitle.length === 1) {
                trackerKey = sameTitle[0].id;
                if (anonymous && sameTitle[0].roleId)
                    state.agent = sameTitle[0].roleId;
            }
        }
    }
    if (trackerKey) {
        if (state.fallbackWorkerKey && state.fallbackWorkerKey !== trackerKey) {
            retireFallbackDetail(rt, state);
        }
        else if (state.fallbackWorkerKey === trackerKey) {
            state.fallbackWorkerKey = undefined;
            state.fallbackDetailRootSessionID = undefined;
        }
        state.workerKey = trackerKey;
        return trackerKey;
    }
    const fallback = state.fallbackWorkerKey ?? createWorkerKey(state.agent || "subagent", state.childID);
    state.fallbackWorkerKey = fallback;
    state.fallbackDetailRootSessionID = state.rootSessionID;
    return fallback;
}
function buildWorkerDetail(rt, state, workerKey) {
    const existing = rt.effortState
        ?.getWorkerDetails?.(state.rootSessionID)
        ?.find((detail) => detail.id === workerKey);
    const base = existing
        ? { ...existing }
        : {
            id: workerKey,
            roleId: state.agent || "subagent",
            label: state.agent || "subagent",
            startedAt: iso(state.startedAt),
        };
    // A placeholder name yields to the agent the host reported later.
    const named = (value) => (value === "subagent" ? undefined : value);
    const next = {
        ...base,
        id: workerKey,
        roleId: named(base.roleId) || state.agent || "subagent",
        label: named(base.label) || state.agent || "subagent",
        status: state.status,
        childSessionID: state.childID,
        startedAt: base.startedAt || iso(state.startedAt),
        phase: state.phase,
        health: state.health,
        reasoningChars: state.reasoningChars,
        outputChars: state.outputChars,
        toolCount: state.toolCount,
        lastEventAt: iso(state.lastEventAt),
    };
    if (state.served) {
        next.model = state.served.model;
        if (state.served.variant)
            next.variant = state.served.variant;
        else
            delete next.variant;
    }
    if (state.lastTool)
        next.lastTool = state.lastTool;
    else
        delete next.lastTool;
    if (state.loadedSkills.length > 0)
        next.loadedSkills = [...state.loadedSkills];
    else
        delete next.loadedSkills;
    if (state.stallReason)
        next.stallReason = state.stallReason;
    else
        delete next.stallReason;
    if (state.failureClass)
        next.failureClass = state.failureClass;
    else
        delete next.failureClass;
    if (state.resultExcerpt)
        next.resultExcerpt = state.resultExcerpt;
    else
        delete next.resultExcerpt;
    if (typeof state.retryUntil === "number" && state.retryUntil > rt.now())
        next.retryUntil = state.retryUntil;
    else
        delete next.retryUntil;
    const usage = rt.usage.get(state.childID);
    if (usage) {
        next.inputTokens = usage.inputTokens;
        next.outputTokens = usage.outputTokens;
        next.reasoningTokens = usage.reasoningTokens;
        next.cacheReadTokens = usage.cacheReadTokens;
        next.cacheWriteTokens = usage.cacheWriteTokens;
        next.costUsd = usage.costUsd;
        if (usage.lastTtftMs !== undefined)
            next.ttftMs = usage.lastTtftMs;
        if (usage.lastTps !== undefined)
            next.tps = usage.lastTps;
    }
    return next;
}
export function emitUpdate(rt, state, workerKey, roleId, transition) {
    const event = {
        sessionID: state.rootSessionID,
        workerId: workerKey,
        roleId,
        status: state.status,
        phase: state.phase,
        health: state.health,
        ...(state.stallReason ? { stallReason: state.stallReason } : {}),
        reasoningChars: state.reasoningChars,
        outputChars: state.outputChars,
        toolCount: state.toolCount,
        ...(state.lastTool ? { lastTool: state.lastTool } : {}),
        lastEventAt: iso(state.lastEventAt),
    };
    safeCall(() => rt.onWorkerChange?.(event));
    if (transition)
        safeCall(() => rt.emitState?.(state.rootSessionID));
}
export function publishDetail(rt, state, transition) {
    const workerKey = resolveWorkerKey(rt, state);
    const detail = buildWorkerDetail(rt, state, workerKey);
    if (state.fallbackWorkerKey === workerKey && !state.workerKey) {
        state.fallbackDetailRootSessionID = state.rootSessionID;
    }
    safeCall(() => rt.effortState?.upsertWorkerDetail?.(state.rootSessionID, detail));
    emitUpdate(rt, state, workerKey, String(detail.roleId ?? state.agent ?? "subagent"), transition);
}
export function maybePublishDetail(rt, state, now, force = false) {
    const phaseChanged = state.lastEmittedPhase !== state.phase;
    const healthChanged = state.lastEmittedHealth !== state.health;
    const statusChanged = state.lastEmittedStatus !== state.status;
    const retryChanged = state.lastEmittedRetryUntil !== state.retryUntil;
    const due = now - state.lastDetailEmitAt >= WORKER_DETAIL_EMIT_INTERVAL_MS;
    if (!force && !phaseChanged && !healthChanged && !statusChanged && !retryChanged && !due)
        return;
    // `state.updated` triggers a full GUI refresh, so routine telemetry skips it.
    const transition = healthChanged || statusChanged || retryChanged;
    state.lastEmittedRetryUntil = state.retryUntil;
    state.lastEmittedPhase = state.phase;
    state.lastEmittedHealth = state.health;
    state.lastEmittedStatus = state.status;
    state.lastDetailEmitAt = now;
    publishDetail(rt, state, transition);
}
//# sourceMappingURL=telemetry.js.map