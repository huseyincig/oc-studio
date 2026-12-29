/** Layer 4: the periodic liveness check. */
import { detectAlternatingCycle } from "./alternation.js";
import { clearWarning, hasSubstantialOutputProgressSinceNudge, softSteer, triggerInterrupt, triggerNudge, } from "./escalation.js";
import { reportProgress } from "./progress-report.js";
import { retryRootResolution } from "./sessions.js";
import { scanStream } from "./stream-loops.js";
import { expireUnconfirmed } from "./unconfirmed.js";
import { secondsSince } from "./util.js";
/** Long reasoning that has produced nothing concrete yet gets one reminder. */
function remindDeadStream(rt, state, current) {
    if (state.deadStreamSteered || state.nudgeSentAt !== undefined)
        return;
    if (state.reasoningChars < rt.config.deadStreamMinReasoningChars)
        return;
    if (state.outputChars > 0 || state.toolCount > 0 || state.toolInputChars > 0)
        return;
    // A quiet stream is the silent-stall check's business.
    if (current - state.lastProgressAt >= rt.config.silentWarnMs)
        return;
    state.deadStreamSteered = softSteer(rt, state, "silent", "reasoning without output", "[OC-Studio Watchdog] Long reasoning with no output yet. When ready, emit a concrete tool call or your final answer.", current);
}
/** A call that keeps reporting the same progress is evidence of a stall, unlike a quiet one. */
function hasFrozenHeartbeat(state) {
    return [...state.pendingTools.values()].some((tool) => tool.frozen && state.activeToolIds.has(tool.activeId));
}
export function runLivenessCheck(rt, current) {
    rt.recovery.retry();
    for (const state of [...rt.workers.values()]) {
        if (state.active)
            retryRootResolution(rt, state, current);
        if (!state.active || state.interrupted || state.interruptInFlight)
            continue;
        // Before the skips below: a busy or queued worker is still worth reporting.
        reportProgress(rt, state, current);
        if (rt.resourceWaiting.has(state.childID))
            continue;
        scanStream(rt, state, "reasoning", "", current);
        scanStream(rt, state, "text", "", current);
        if (state.interrupted || state.interruptInFlight)
            continue;
        if (state.phase === "starting" && !state.executionStarted)
            continue;
        if (state.retryUntil !== undefined && current < state.retryUntil)
            continue;
        // The quiet window restarts when the provider retry is due.
        const retryFloor = state.retryUntil ?? 0;
        const quietSince = Math.max(state.lastProgressAt, retryFloor);
        expireUnconfirmed(rt, state, current);
        const activeWork = state.activeToolIds.size > 0 || state.activeShellIds.size > 0 || state.compacting;
        if (!activeWork)
            remindDeadStream(rt, state, current);
        const multiplier = activeWork ? rt.config.activeToolMultiplier : 1;
        if (state.nudgeSentAt === undefined) {
            // A tool, shell or render may run silently for as long as it needs; a steer would only disturb it.
            if (activeWork && !hasFrozenHeartbeat(state))
                continue;
            const effectiveSilentWarnMs = rt.config.silentWarnMs * multiplier;
            if (current - quietSince >= effectiveSilentWarnMs) {
                const elapsedMs = Math.max(0, current - quietSince);
                if (!activeWork && state.silentNudgeCount >= 2) {
                    triggerInterrupt(rt, state, "stall", `repeated silent stall after ${state.silentNudgeCount} nudges`, current);
                }
                else {
                    triggerNudge(rt, state, "silent", `no progress for ${secondsSince(current, quietSince)}s while ${state.phase}`, current, elapsedMs);
                }
            }
            continue;
        }
        // Never Stage-2 interrupt active long-running tools, shells or compaction.
        if (activeWork)
            continue;
        if (state.nudgeReason === "silent" && hasSubstantialOutputProgressSinceNudge(state)) {
            clearWarning(rt, state, current);
            continue;
        }
        // A successful alternating cycle is steer-only; if it then goes quiet,
        // drop the loop warning so ordinary silent-stall handling takes over.
        if (state.nudgeReason === "tool_loop") {
            const cycle = detectAlternatingCycle(state.toolHistory.entries, rt.config.maxIdenticalToolCalls, rt.config.maxAlternationRepeats);
            if (cycle && !cycle.allFailed) {
                if (current - state.lastProgressAt >= rt.config.silentWarnMs) {
                    clearWarning(rt, state, current);
                }
                continue;
            }
        }
        // Some output holds a loop warning, but only while it keeps coming.
        if (state.nudgeReason !== "silent" && hasSubstantialOutputProgressSinceNudge(state)) {
            if (current - quietSince >= rt.config.silentWarnMs) {
                clearWarning(rt, state, current);
            }
            continue;
        }
        if (current - Math.max(state.nudgeSentAt, retryFloor) < rt.config.graceAfterNudgeMs)
            continue;
        triggerInterrupt(rt, state, "stall", `silent freeze persisted ${secondsSince(current, state.nudgeSentAt)}s after nudge with no substantial progress`, current);
    }
}
//# sourceMappingURL=tick.js.map