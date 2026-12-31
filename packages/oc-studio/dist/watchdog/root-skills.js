/** Layer 2: skills loaded by root sessions, which are never supervised as workers. */
import { appendSkillName, sanitizeSkillName } from "../skill-names.js";
import { explicitToolName, knownToolName, toolCallIdOf } from "./payload.js";
import { MAX_PENDING_TOOLS, MAX_ROOT_SKILL_SESSIONS } from "./types.js";
import { isRecord, safeCall } from "./util.js";
function setBounded(map, key, value, limit) {
    // Re-inserting an existing key makes eviction least recently updated.
    if (!map.delete(key) && map.size >= limit) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined)
            map.delete(oldest);
    }
    map.set(key, value);
}
function addRootSkill(rt, sessionID, value) {
    const skills = rt.rootSkills.get(sessionID) ?? [];
    if (!appendSkillName(skills, value))
        return;
    setBounded(rt.rootSkills, sessionID, skills, MAX_ROOT_SKILL_SESSIONS);
    safeCall(() => rt.emitState?.(sessionID));
}
/** An empty name marks a `skill` call whose input has not arrived yet. */
function setPendingCall(rt, sessionID, callID, skill) {
    const calls = rt.rootPendingSkillCalls.get(sessionID) ?? new Map();
    setBounded(calls, callID, skill, MAX_PENDING_TOOLS);
    setBounded(rt.rootPendingSkillCalls, sessionID, calls, MAX_ROOT_SKILL_SESSIONS);
}
function takePendingCall(rt, sessionID, callID) {
    const calls = rt.rootPendingSkillCalls.get(sessionID);
    const skill = calls?.get(callID);
    calls?.delete(callID);
    if (calls?.size === 0)
        rt.rootPendingSkillCalls.delete(sessionID);
    return skill;
}
export function trackRootSkillEvent(rt, sessionID, type, data) {
    if (type === "session.skill.activated") {
        addRootSkill(rt, sessionID, data.id ?? data.name);
        return;
    }
    const callID = toolCallIdOf(data);
    if (!callID)
        return;
    if (type === "session.tool.input.started") {
        if (knownToolName(explicitToolName(data))?.toLowerCase() === "skill") {
            setPendingCall(rt, sessionID, callID, "");
        }
    }
    else if (type === "session.tool.called") {
        const tool = knownToolName(explicitToolName(data));
        const isSkill = tool
            ? tool.toLowerCase() === "skill"
            : rt.rootPendingSkillCalls.get(sessionID)?.has(callID);
        const skill = isSkill && isRecord(data.input) ? sanitizeSkillName(data.input.id ?? data.input.name) : undefined;
        if (skill)
            setPendingCall(rt, sessionID, callID, skill);
    }
    else if (type === "session.tool.success") {
        addRootSkill(rt, sessionID, takePendingCall(rt, sessionID, callID));
    }
    else if (type === "session.tool.failed") {
        takePendingCall(rt, sessionID, callID);
    }
}
/** Applies the events held back while the session was not yet known to be a root. */
export function replayRootSkillEvents(rt, sessionID) {
    const queued = rt.pendingLookupEvents.get(sessionID);
    if (!queued)
        return;
    rt.pendingLookupEvents.delete(sessionID);
    // Not re-ingested: usage was already counted when these events first arrived.
    for (const event of queued) {
        if (!isRecord(event))
            continue;
        trackRootSkillEvent(rt, sessionID, String(event.type), isRecord(event.data) ? event.data : {});
    }
}
//# sourceMappingURL=root-skills.js.map