/** Gathers child session facts from the host before a delegation reuses it. */
import { safeCall } from "./delegation-workers-model.js";
import { callerRoleOf, delegatingSessionOf, isChildTracked } from "./delegation-workers.js";
import { assessSessionReuse } from "./session-reuse-fitness.js";
const LOOKUP_DEADLINE_MS = 2_000;
const MAX_PARENT_HOPS = 8;
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value) {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
const parentOf = (record) => text(record.parentID) ?? text(record.parentId);
/** Root of an ancestor chain, `stopAt` when it is met, or undefined when unknown. */
async function rootOf(lookup, from, stopAt) {
    let current = from;
    for (let hops = 0; hops < MAX_PARENT_HOPS; hops += 1) {
        if (current === stopAt)
            return current;
        const record = await lookup(current);
        if (!record)
            return undefined;
        const parent = parentOf(record);
        if (!parent)
            return current;
        current = parent;
    }
    return undefined;
}
async function lookupFacts(input, lookup) {
    const { childID, callerSessionID } = input;
    const child = await lookup(childID);
    if (!child)
        return {};
    const childAgent = text(child.agent) ?? text(child.agentID);
    const parent = parentOf(child);
    const childRootID = parent ? await rootOf(lookup, parent, callerSessionID) : childID;
    const callerRootID = childRootID === callerSessionID
        ? callerSessionID
        : childRootID && callerSessionID
            ? await rootOf(lookup, callerSessionID)
            : undefined;
    return { childAgent, childRootID, callerRootID, hasParent: !!parent };
}
/** Fills what the host did not tell us from the tracker; read in the decision tick. */
function withTrackedFacts(input, found, active) {
    const { effortState, childID, callerSessionID } = input;
    const { hasParent, ...facts } = found;
    const trackedAgent = callerRoleOf({ sessionID: childID }, effortState);
    // Without a parent the record cannot place a running child in a conversation.
    if (active && !hasParent)
        delete facts.childRootID;
    const launcher = delegatingSessionOf(effortState, childID);
    const incomplete = !facts.childRootID || !facts.callerRootID;
    if (callerSessionID && launcher === callerSessionID && (!hasParent || incomplete)) {
        const root = (hasParent ? (facts.childRootID ?? facts.callerRootID) : undefined) ?? callerSessionID;
        facts.childRootID = root;
        facts.callerRootID = root;
    }
    else if (callerSessionID && launcher && launcher !== callerSessionID && incomplete) {
        // Another conversation launched this child and the host cannot say otherwise.
        facts.childRootID = launcher;
        facts.callerRootID = callerSessionID;
    }
    return { ...facts, ...(trackedAgent ? { trackedAgent } : {}) };
}
/** Turns a `fresh` decision into a new-session call and records it in the feed. */
export function applyReuseDecision(decision, input, effortState, sessionID, agent) {
    if (decision.action !== "fresh")
        return;
    delete input.sessionID;
    input.prompt = `${decision.promptNote}\n\n${text(input.prompt) ?? ""}`;
    if (!sessionID)
        return;
    const state = effortState;
    safeCall(() => state.recordActivity?.(sessionID, {
        kind: "delegation",
        label: decision.note,
        roleId: agent,
        status: "rotated",
    }));
}
const MAX_PENDING_STEERS = 128;
/** Generous, since a permission prompt can hold a call between acceptance and delivery. */
const STEER_STALE_MS = 30 * 60_000;
const steers = new WeakMap();
/** The child is part of the key because Code Mode calls can share one call ID. */
function steerKey(sessionID, callID, childID) {
    return JSON.stringify([sessionID ?? "", callID ?? "", childID]);
}
function takeSteer(pending, key) {
    const queue = pending.get(key);
    const steer = queue?.shift();
    if (queue?.length === 0)
        pending.delete(key);
    return steer;
}
function dropMark({ afterSteer, seenAt }, key) {
    const count = afterSteer.get(key) ?? 0;
    if (count > 1)
        afterSteer.set(key, count - 1);
    else {
        afterSteer.delete(key);
        seenAt.delete(key);
    }
}
function forgetKey({ pending, afterSteer, seenAt }, key) {
    pending.delete(key);
    afterSteer.delete(key);
    seenAt.delete(key);
}
/** Forgets steers whose tool or `execute.after` never came. */
function sweepSteers(registry) {
    const cutoff = Date.now() - STEER_STALE_MS;
    for (const [key, queue] of registry.pending) {
        while (queue.length > 0 && (queue[0].queuedAt ?? 0) < cutoff) {
            queue.shift();
            dropMark(registry, key);
        }
        if (queue.length === 0)
            registry.pending.delete(key);
    }
    for (const [key, at] of registry.seenAt)
        if (at < cutoff)
            forgetKey(registry, key);
}
function trimSteers(registry) {
    const { pending, afterSteer } = registry;
    let total = 0;
    for (const queue of pending.values())
        total += queue.length;
    for (; total > MAX_PENDING_STEERS; total -= 1) {
        const key = pending.keys().next().value;
        takeSteer(pending, key);
        dropMark(registry, key);
    }
    // Delivered calls still awaiting `execute.after` go before any undelivered one.
    for (const key of afterSteer.keys()) {
        if (afterSteer.size <= MAX_PENDING_STEERS)
            break;
        if (!pending.has(key))
            forgetKey(registry, key);
    }
}
export function registerPendingSteer(effortState, event, entry) {
    let registry = steers.get(effortState);
    if (!registry) {
        registry = { pending: new Map(), afterSteer: new Map(), seenAt: new Map() };
        steers.set(effortState, registry);
    }
    sweepSteers(registry);
    const key = steerKey(entry.sessionID, event.id ?? event.callID, entry.childID);
    registry.pending.set(key, [...(registry.pending.get(key) ?? []), { ...entry, queuedAt: Date.now() }]);
    registry.afterSteer.set(key, (registry.afterSteer.get(key) ?? 0) + 1);
    registry.seenAt.set(key, Date.now());
    trimSteers(registry);
}
/** Queues a steer for the tool to deliver, or refuses when the host cannot steer. */
export function queueSteer(host, event, { childID, note }, request) {
    const { agent, sessionID, prompt, text: steerText } = request;
    if (typeof host.ctx.session?.prompt !== "function") {
        throw new Error(`Session ${childID} (${agent}) is still active and cannot be steered on this host; ` +
            `wait for it to finish instead of starting a duplicate worker.`);
    }
    if (!prompt.trim())
        throw new Error(`Cannot steer active ${agent} (${childID}) with an empty prompt.`);
    const checkActive = () => host.getChildReuseState?.(childID);
    registerPendingSteer(host.effortState, event, {
        childID, agent, note, sessionID, text: steerText, checkActive, supervised: checkActive()?.active === true,
    });
}
/**
 * A supervisor that never saw the child running (disabled, or not started yet)
 * reports it inactive; that only counts once no pending call holds the child.
 */
function hasEnded(effortState, steer) {
    const state = steer.checkActive?.();
    if (!state)
        return false;
    if (state.deleted || state.interrupted)
        return true;
    return !state.active && (steer.supervised === true || !isChildTracked(effortState, steer.childID));
}
/** Delivers the steer queued for this `oc_delegate` call; `undefined` when there is none. */
export async function executePendingSteer(effortState, ctx, input, context, onSteered) {
    const registry = effortState && steers.get(effortState);
    const childID = isRecord(input) ? text(input.sessionID) : undefined;
    if (!registry || !childID)
        return undefined;
    const key = steerKey(context?.sessionID, context?.id ?? context?.callID, childID);
    sweepSteers(registry);
    const steer = takeSteer(registry.pending, key);
    if (!steer)
        return undefined;
    const signal = context?.signal;
    if (signal?.aborted)
        throw new DOMException("The steering call was aborted.", "AbortError");
    if (hasEnded(effortState, steer)) {
        throw new Error(`Target ${steer.agent} (${steer.childID}) is no longer active; delegate again instead of steering.`);
    }
    const target = `active ${steer.agent} (${steer.childID})`;
    try {
        if (typeof ctx?.session?.prompt !== "function")
            throw new Error("the host cannot steer sessions");
        const message = { sessionID: steer.childID, delivery: "steer", text: steer.text };
        await ctx.session.prompt(message, signal ? { signal } : undefined);
    }
    catch (error) {
        if (signal?.aborted || error?.name === "AbortError")
            throw error;
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to steer ${target}: ${reason} — wait for it to finish or inspect its status before retrying.`, { cause: error });
    }
    if (steer.sessionID) {
        const state = effortState;
        safeCall(() => state.recordActivity?.(steer.sessionID, {
            kind: "delegation",
            label: steer.note,
            roleId: steer.agent,
            status: "steered",
        }));
    }
    safeCall(() => onSteered?.(steer.sessionID));
    return {
        content: `Delivered steering update to active ${steer.agent} session ${steer.childID} (delivery: steer). ` +
            `No duplicate worker was started; wait for ${steer.childID} to finish before reading outputs or sending another task.`,
        metadata: { title: `Steered ${steer.agent}`, steered: true, sessionID: steer.childID, agent: steer.agent },
    };
}
/** True once for a steered call, which neither started a worker nor ends one. */
export function consumeSteeredAfterCall(effortState, event) {
    // A host may report either name for a rewritten call.
    if (event.tool !== "oc_delegate" && event.tool !== "subagent")
        return false;
    const marked = isRecord(event.result) && isRecord(event.result.metadata) && event.result.metadata.steered === true;
    const registry = steers.get(effortState);
    const childID = isRecord(event.input) ? text(event.input.sessionID) : undefined;
    if (!registry || !childID)
        return marked;
    const key = steerKey(event.sessionID, event.id ?? event.callID, childID);
    const count = registry.afterSteer.get(key);
    if (!count)
        return marked;
    dropMark(registry, key);
    // Drops the steer of a call that ended without ever delivering it.
    if ((registry.pending.get(key)?.length ?? 0) >= count)
        takeSteer(registry.pending, key);
    return true;
}
/**
 * Resolves host facts, then returns a synchronous decision. Call it in the same
 * tick as `trackDelegatedWorker` so parallel calls cannot both claim one child.
 */
export async function prepareReuseGate(input) {
    const { ctx, effortState, childID, requestedAgent } = input;
    const { lookup, done } = hostLookup(ctx);
    let facts;
    try {
        facts = await lookupFacts(input, lookup);
    }
    finally {
        done();
    }
    return () => {
        const state = input.getChildReuseState?.(childID);
        const active = state?.active === true || isChildTracked(effortState, childID);
        return assessSessionReuse({
            ...withTrackedFacts(input, facts, active),
            ...state,
            childID,
            requestedAgent,
            active,
        });
    };
}
/** The agent the host records for a session, or "" when it cannot say. */
export async function sessionAgentOf(ctx, sessionID) {
    const { lookup, done } = hostLookup(ctx);
    try {
        const record = sessionID ? await lookup(sessionID) : undefined;
        return text(record?.agent) ?? text(record?.agentID) ?? "";
    }
    finally {
        done();
    }
}
/** Session records under one shared deadline; call `done` when finished. */
function hostLookup(ctx) {
    let timer;
    const deadline = new Promise((resolve) => {
        timer = setTimeout(() => resolve(undefined), LOOKUP_DEADLINE_MS);
        timer.unref?.();
    });
    const lookup = async (sessionID) => {
        try {
            const raw = await Promise.race([
                Promise.resolve().then(() => ctx.session?.get({ sessionID })),
                deadline,
            ]);
            const record = isRecord(raw) && isRecord(raw.data) ? raw.data : raw;
            // Only a record for the requested session is definitive.
            return isRecord(record) && record.id === sessionID ? record : undefined;
        }
        catch {
            return undefined;
        }
    };
    return { lookup, done: () => clearTimeout(timer) };
}
//# sourceMappingURL=session-reuse-gate.js.map