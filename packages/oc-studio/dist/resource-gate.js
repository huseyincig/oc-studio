/**
 * Admission control for heavy shell jobs and the single Krita bridge. Heavy
 * work is only ever delayed; a Krita call is refused, retryably, rather than
 * run on top of another one.
 */
import { isAutomationSessionID } from "./automation-session.js";
import { classifyToolCall, shellCommandOf } from "./resource-gate-classify.js";
import { createResourceSlots } from "./resource-gate-slots.js";
export { MAX_QUEUED_JOBS } from "./resource-gate-slots.js";
const MAX_ENDED_SHELLS = 256;
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
const text = (value) => (typeof value === "string" ? value : "");
const callIDOf = (event) => text(event.id ?? event.callID);
/** Present when a shell call returned while its process keeps running. */
function runningShell(result) {
    if (!isRecord(result))
        return undefined;
    const found = [result, result.output, result.metadata].filter(isRecord);
    if (!found.some((part) => part.status === "running"))
        return undefined;
    const shellID = found.map((part) => text(part.shellID ?? part.shellId)).find(Boolean);
    return shellID ? { shellID } : {};
}
export function createResourceGate(options) {
    const slots = createResourceSlots(options);
    const { active, evict, release, releaseWhere } = slots;
    /** Recently ended shells; the value records whether a lease was released for it. */
    const ended = new Map();
    let disposed = false;
    const shellEnded = (shellID) => {
        if (!shellID)
            return;
        const released = ended.get(shellID) === true || [...active].some((lease) => lease.shellID === shellID);
        ended.delete(shellID);
        ended.set(shellID, released);
        if (ended.size > MAX_ENDED_SHELLS)
            ended.delete(ended.keys().next().value);
        releaseWhere((lease) => lease.shellID === shellID);
    };
    const handleJob = (info) => {
        if (!isRecord(info) || info.kind !== "shell" || isAutomationSessionID(info.sessionID))
            return;
        const sessionID = text(info.sessionID);
        const shellID = text(info.shellID);
        const unbound = [...active].find((lease) => lease.pool === "heavy" && !lease.shellID && lease.sessionID === sessionID && lease.command === info.command);
        const bound = [...active].some((lease) => lease.shellID === shellID);
        if (info.status === "running") {
            if (!shellID || bound || !unbound)
                return;
            unbound.shellID = shellID;
            if (ended.has(shellID))
                release(unbound);
        }
        else {
            if (!bound && unbound?.background)
                release(unbound);
            shellEnded(shellID);
        }
    };
    const handleEvent = (event) => {
        if (disposed || !isRecord(event) || !isRecord(event.data))
            return;
        const { type, data } = event;
        if (isAutomationSessionID(data.sessionID))
            return;
        const sessionID = text(data.sessionID);
        const at = typeof event.created === "number" ? event.created : Number.POSITIVE_INFINITY;
        const own = (lease) => lease.sessionID === sessionID && lease.requestedAt <= at;
        switch (type) {
            case "session.tool.success":
            case "session.tool.failed": {
                const callID = text(data.id ?? data.callID);
                if (!sessionID || !callID)
                    return;
                const call = (lease) => own(lease) && lease.callID === callID;
                evict(call);
                releaseWhere((lease) => call(lease) && !lease.codemode && !lease.background);
                return;
            }
            case "session.execution.succeeded":
                // Code Mode calls cannot outlive a finished execution either.
                releaseWhere((lease) => own(lease) && !lease.background);
                return;
            case "session.execution.failed":
            case "session.execution.interrupted":
                evict(own);
                releaseWhere((lease) => own(lease) && !lease.background);
                return;
            case "session.deleted":
                evict((lease) => lease.sessionID === sessionID);
                releaseWhere((lease) => lease.sessionID === sessionID);
                return;
            case "experimental.job.updated":
                handleJob(data.info);
                return;
            case "shell.exited":
            case "shell.deleted":
                shellEnded(text(data.id));
                return;
        }
    };
    const completed = (event) => {
        const pool = classifyToolCall(event);
        if (!pool)
            return;
        const running = event.status === "error" ? undefined : runningShell(event.result);
        if (running?.shellID && ended.get(running.shellID))
            return;
        const candidates = [...active].filter((lease) => lease.pool === pool &&
            !lease.background &&
            lease.sessionID === event.sessionID &&
            lease.callID === callIDOf(event) &&
            lease.codemode === (event.codemode === true));
        // Parallel Code Mode calls can share a call ID; the command tells them apart.
        const command = shellCommandOf(event.input);
        const lease = candidates.find((item) => running?.shellID && item.shellID === running.shellID) ??
            candidates.find((item) => item.command === command) ??
            candidates[0];
        if (!lease)
            return;
        if (!running)
            return release(lease);
        lease.background = true;
        lease.shellID ??= running.shellID;
        if (lease.shellID && ended.has(lease.shellID))
            release(lease);
    };
    const reconcileIdle = (sessionID, background) => {
        if (disposed || isAutomationSessionID(sessionID))
            return 0;
        const shells = background.filter((job) => job.kind === "shell");
        const running = new Set(shells.map((job) => job.shellID));
        // A lease that never learned its shell ID may be any of the listed shells.
        const gone = (lease) => (lease.shellID ? !running.has(lease.shellID) : shells.length === 0);
        const stale = [...active].filter((lease) => lease.background && lease.sessionID === sessionID && gone(lease));
        stale.forEach(release);
        return stale.length;
    };
    const dispose = () => {
        if (disposed)
            return;
        disposed = true;
        slots.dispose();
        ended.clear();
        options.signal?.removeEventListener("abort", dispose);
    };
    if (options.signal?.aborted)
        dispose();
    else
        options.signal?.addEventListener("abort", dispose, { once: true });
    return {
        wrapBefore: (baseHook) => async (event) => {
            await baseHook(event);
            if (isAutomationSessionID(event.sessionID))
                return;
            const pool = classifyToolCall(event);
            if (!pool)
                return;
            const command = shellCommandOf(event.input);
            await slots.acquire({
                pool,
                sessionID: event.sessionID,
                callID: callIDOf(event),
                codemode: event.codemode === true,
                ...(command !== undefined ? { command } : {}),
                requestedAt: Date.now(),
            });
        },
        wrapAfter: (baseHook) => async (event) => {
            if (!isAutomationSessionID(event.sessionID))
                completed(event);
            await baseHook(event);
        },
        handleEvent,
        reconcileIdle,
        onReconnect: slots.onReconnect,
        snapshot: slots.snapshot,
        dispose,
    };
}
//# sourceMappingURL=resource-gate.js.map