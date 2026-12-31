/** Layer 6: synchronous event routing (lifecycle first, then per-turn dispatch). */
import { bareModelKey } from "../creative-lab-models.js";
import { classifyFailure } from "../failure-classifier.js";
import { appendSkillName } from "../skill-names.js";
import { dispatchChildEvent } from "./dispatch.js";
import { recoveryKey } from "./recovery.js";
import { replayRootSkillEvents, trackRootSkillEvent } from "./root-skills.js";
import { kickRootResolution, queuePendingLookupEvent, rememberMeta, resolveRootChainSync, retryRootResolution, scheduleMissingLookup, } from "./sessions.js";
import { toolCallIdOf } from "./payload.js";
import { bindChildByCall, maybePublishDetail, retireFallbackDetail } from "./telemetry.js";
import { createState, finishWorker, resetTurn } from "./turns.js";
import { TERMINAL_EXECUTION_EVENTS } from "./types.js";
import { isUsageEvent } from "./usage-telemetry.js";
import { isRecord, nonEmpty } from "./util.js";
function eventTime(event, fallback) {
    const created = typeof event.created === "string" ? Date.parse(event.created) : event.created;
    return typeof created === "number" && Number.isFinite(created) ? created : fallback;
}
function handleDeleted(rt, sessionID) {
    const state = rt.workers.get(sessionID);
    if (state) {
        if (state.interruptReported && !state.interrupted) {
            rt.recovery.drop(state.rootSessionID, sessionID);
        }
        retireFallbackDetail(rt, state, "interrupted");
        rt.workers.delete(sessionID);
    }
    rt.progress.drop(sessionID);
    rt.rootResolutionInFlight.delete(sessionID);
    rt.lookupInFlight.delete(sessionID);
    rt.lookupFailedAt.delete(sessionID);
    rt.pendingLookupEvents.delete(sessionID);
    rt.resourceWaiting.delete(sessionID);
    rt.childCallBindings.delete(sessionID);
    rt.rootSkills.delete(sessionID);
    rt.rootPendingSkillCalls.delete(sessionID);
    rt.usage.forget(sessionID);
    const meta = rt.sessionMeta.get(sessionID) ?? { child: false };
    meta.ended = true;
    meta.deleted = true;
    rememberMeta(rt, sessionID, meta);
}
function handleCreated(rt, sessionID, data, now) {
    const parentID = nonEmpty(data.parentID) ?? nonEmpty(data.parentId);
    const agent = nonEmpty(data.agent) ?? nonEmpty(data.agentID);
    const title = nonEmpty(data.title);
    const existing = rt.workers.get(sessionID);
    if (existing) {
        if (title)
            existing.title = title;
        if (agent && (!existing.agent || existing.agent === "subagent")) {
            existing.agent = agent;
        }
        const meta = rt.sessionMeta.get(sessionID);
        if (meta?.child) {
            if (agent && !meta.agent)
                meta.agent = agent;
            if (parentID && !meta.parentID)
                meta.parentID = parentID;
            rememberMeta(rt, sessionID, meta);
        }
        return;
    }
    if (!parentID || parentID.startsWith("ses_aut_")) {
        rememberMeta(rt, sessionID, { child: false });
        replayRootSkillEvents(rt, sessionID);
        return;
    }
    rt.pendingLookupEvents.delete(sessionID);
    const chain = resolveRootChainSync(rt, parentID);
    const state = createState(sessionID, parentID, chain.root, agent ?? "subagent", now);
    const model = isRecord(data.model) ? data.model : undefined;
    const providerID = nonEmpty(model?.providerID);
    const modelID = nonEmpty(model?.id) ?? nonEmpty(model?.modelID);
    if (providerID && modelID)
        state.model = bareModelKey(`${providerID}/${modelID}`);
    if (title)
        state.title = title;
    rememberMeta(rt, sessionID, { child: true, parentID, agent: state.agent, ended: false });
    state.birth = rt.recovery.stamp();
    rt.workers.set(sessionID, state);
    rt.recovery.supersede(state.rootSessionID, recoveryKey(state));
    if (chain.unresolved)
        kickRootResolution(rt, sessionID, chain.unresolved);
    maybePublishDetail(rt, state, now, true);
}
export function ingestEvent(rt, event) {
    if (!isRecord(event))
        return;
    const type = nonEmpty(event.type);
    if (!type)
        return;
    const data = isRecord(event.data) ? event.data : {};
    const sessionID = nonEmpty(data.sessionID);
    if (!sessionID)
        return;
    const now = rt.now();
    const terminal = TERMINAL_EXECUTION_EVENTS.has(type);
    if (terminal)
        rt.recovery.clearRecords(sessionID);
    else if (type === "session.deleted")
        rt.recovery.forget(sessionID);
    if (sessionID.startsWith("ses_aut_"))
        return;
    if (type === "session.deleted") {
        handleDeleted(rt, sessionID);
        return;
    }
    if (rt.sessionMeta.get(sessionID)?.deleted)
        return;
    if (isUsageEvent(type)) {
        rt.usage.ingest(type, sessionID, data, eventTime(event, now));
        // Only step boundaries concern supervision; the rest must not queue lookups.
        if (type !== "session.step.started" && type !== "session.step.ended")
            return;
    }
    if (type === "session.tool.progress" && isRecord(data.metadata)) {
        const callID = toolCallIdOf(data);
        const child = nonEmpty(data.metadata.sessionID);
        if (callID && child)
            bindChildByCall(rt, sessionID, callID, child);
    }
    if (type === "session.created") {
        handleCreated(rt, sessionID, data, now);
        return;
    }
    if (terminal) {
        const state = rt.workers.get(sessionID);
        if (!state && rt.lookupInFlight.has(sessionID)) {
            queuePendingLookupEvent(rt, sessionID, event);
            return;
        }
        if (state) {
            finishWorker(rt, state, now, type === "session.execution.succeeded"
                ? "completed"
                : type === "session.execution.failed"
                    ? "failed"
                    : "interrupted", type === "session.execution.failed" ? classifyFailure(data.error) : undefined);
            // `finishWorker` restores the budget by agent; a seat's key also names its model.
            if (type === "session.execution.succeeded" && !state.interrupted) {
                rt.recovery.resetAgent(state.rootSessionID, recoveryKey(state));
            }
            rt.workers.delete(sessionID);
        }
        rt.rootResolutionInFlight.delete(sessionID);
        const meta = rt.sessionMeta.get(sessionID);
        if (meta?.child) {
            meta.ended = true;
            if (state)
                meta.loadedSkills = [...state.loadedSkills];
            rememberMeta(rt, sessionID, meta);
        }
        return;
    }
    let state = rt.workers.get(sessionID);
    if (!state) {
        let meta = rt.sessionMeta.get(sessionID);
        // Only our own re-adoption after a reload names the parent here; it counts as a resume.
        const adopter = type === "session.execution.started" ? nonEmpty(data.parentID) : undefined;
        if (!meta && adopter) {
            meta = { child: true, parentID: adopter, agent: nonEmpty(data.agent), ended: true };
            rememberMeta(rt, sessionID, meta);
        }
        if (meta && !meta.child) {
            replayRootSkillEvents(rt, sessionID);
            trackRootSkillEvent(rt, sessionID, type, data);
            return;
        }
        if (meta?.child && meta.ended && type !== "session.execution.started") {
            // A resumed child can be handed a skill before its next turn starts.
            if (type === "session.skill.activated")
                appendSkillName((meta.loadedSkills ??= []), data.id ?? data.name);
            return;
        }
        if (!meta?.child) {
            queuePendingLookupEvent(rt, sessionID, event);
            scheduleMissingLookup(rt, sessionID, now);
            return;
        }
        if (!meta.parentID)
            return;
        const chain = resolveRootChainSync(rt, meta.parentID);
        state = createState(sessionID, meta.parentID, chain.root, meta.agent ?? "subagent", now);
        state.birth = rt.recovery.stamp();
        state.loadedSkills = [...(meta.loadedSkills ?? [])];
        rt.workers.set(sessionID, state);
        // A resumed child is not a replacement for another one.
        if (!meta.ended)
            rt.recovery.supersede(state.rootSessionID, recoveryKey(state));
        if (chain.unresolved)
            kickRootResolution(rt, sessionID, chain.unresolved);
    }
    retryRootResolution(rt, state, now);
    if (type === "session.execution.started") {
        const eventAgent = nonEmpty(data.agent) ?? nonEmpty(data.agentID);
        const midTurnActivity = state.nudgeSentAt !== undefined ||
            state.interrupted ||
            state.reasoningChars > 0 ||
            state.outputChars > 0 ||
            state.toolCount > 0 ||
            state.activeToolIds.size > 0 ||
            state.activeShellIds.size > 0 ||
            state.compacting;
        const shouldReset = !state.active ||
            state.phase === "idle" ||
            (state.phase === "starting" && !midTurnActivity);
        if (shouldReset) {
            rt.recovery.drop(state.rootSessionID, sessionID);
            resetTurn(rt, state, now, eventAgent ?? state.agent);
        }
        else if (eventAgent && (!state.agent || state.agent === "subagent")) {
            state.agent = eventAgent;
        }
        const meta = rt.sessionMeta.get(sessionID);
        if (meta) {
            meta.ended = false;
            meta.agent = state.agent;
            rememberMeta(rt, sessionID, meta);
        }
        if (shouldReset)
            maybePublishDetail(rt, state, now, true);
        return;
    }
    dispatchChildEvent(rt, state, type, data, now);
}
//# sourceMappingURL=ingest.js.map