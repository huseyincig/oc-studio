/** Gathers child session facts from the host before a delegation reuses it. */
import { safeCall } from "./delegation-workers-model.js";
import type { DelegationWorkerStateLike } from "./delegation-workers-model.js";
import { callerRoleOf, delegatingSessionOf, isChildTracked } from "./delegation-workers.js";
import { assessSessionReuse } from "./session-reuse-fitness.js";
import type { ChildReuseState, ReuseDecision, ReuseFacts } from "./session-reuse-fitness.js";

const LOOKUP_DEADLINE_MS = 2_000;
const MAX_PARENT_HOPS = 8;

export interface ReuseGateInput {
  ctx: { session?: { get(input: { sessionID: string }): Promise<unknown> | unknown } };
  effortState: object;
  childID: string;
  requestedAgent: string;
  callerSessionID: string;
  getChildReuseState?: (childID: string) => ChildReuseState | undefined;
}

type SessionRecord = Record<string, unknown>;
type Lookup = (sessionID: string) => Promise<SessionRecord | undefined>;

function isRecord(value: unknown): value is SessionRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const parentOf = (record: SessionRecord) => text(record.parentID) ?? text(record.parentId);

/** Root of an ancestor chain, `stopAt` when it is met, or undefined when unknown. */
async function rootOf(lookup: Lookup, from: string, stopAt?: string): Promise<string | undefined> {
  let current = from;
  for (let hops = 0; hops < MAX_PARENT_HOPS; hops += 1) {
    if (current === stopAt) return current;
    const record = await lookup(current);
    if (!record) return undefined;
    const parent = parentOf(record);
    if (!parent) return current;
    current = parent;
  }
  return undefined;
}

async function lookupFacts(input: ReuseGateInput, lookup: Lookup) {
  const { childID, callerSessionID } = input;
  const child = await lookup(childID);
  if (!child) return {};
  const childAgent = text(child.agent) ?? text(child.agentID);
  const parent = parentOf(child);
  const childRootID = parent ? await rootOf(lookup, parent, callerSessionID) : childID;
  const callerRootID =
    childRootID === callerSessionID
      ? callerSessionID
      : childRootID && callerSessionID
        ? await rootOf(lookup, callerSessionID)
        : undefined;
  return { childAgent, childRootID, callerRootID, hasParent: !!parent };
}

/** Fills what the host did not tell us from the tracker; read in the decision tick. */
function withTrackedFacts(
  input: ReuseGateInput,
  found: Awaited<ReturnType<typeof lookupFacts>>,
  active: boolean,
): Partial<ReuseFacts> {
  const { effortState, childID, callerSessionID } = input;
  const { hasParent, ...facts } = found;
  const trackedAgent = callerRoleOf({ sessionID: childID }, effortState);
  // Without a parent the record cannot place a running child in a conversation.
  if (active && !hasParent) delete facts.childRootID;
  const launcher = delegatingSessionOf(effortState, childID);
  const incomplete = !facts.childRootID || !facts.callerRootID;
  if (callerSessionID && launcher === callerSessionID && (!hasParent || incomplete)) {
    const root = (hasParent ? (facts.childRootID ?? facts.callerRootID) : undefined) ?? callerSessionID;
    facts.childRootID = root;
    facts.callerRootID = root;
  } else if (callerSessionID && launcher && launcher !== callerSessionID && incomplete) {
    // Another conversation launched this child and the host cannot say otherwise.
    facts.childRootID = launcher;
    facts.callerRootID = callerSessionID;
  }
  return { ...facts, ...(trackedAgent ? { trackedAgent } : {}) };
}

/** Turns a `fresh` decision into a new-session call and records it in the feed. */
export function applyReuseDecision(
  decision: ReuseDecision,
  input: SessionRecord,
  effortState: object,
  sessionID: string,
  agent: string,
): void {
  if (decision.action !== "fresh") return;
  delete input.sessionID;
  input.prompt = `${decision.promptNote}\n\n${text(input.prompt) ?? ""}`;
  if (!sessionID) return;
  const state = effortState as DelegationWorkerStateLike;
  safeCall(() =>
    state.recordActivity?.(sessionID, {
      kind: "delegation",
      label: decision.note,
      roleId: agent,
      status: "rotated",
    }),
  );
}

const MAX_PENDING_STEERS = 128;
/** Generous, since a permission prompt can hold a call between acceptance and delivery. */
const STEER_STALE_MS = 30 * 60_000;

export interface PendingSteer {
  childID: string;
  agent: string;
  text: string;
  note: string;
  sessionID: string;
  /** Re-read right before delivery. */
  checkActive?: () => ChildReuseState | undefined;
  /** The supervisor reported the child running when the steer was accepted. */
  supervised?: boolean;
  /** Set on registration. */
  queuedAt?: number;
}

/** The part of the host or tool-call context that steering reads. */
export interface SteerContext {
  session?: {
    prompt?(
      input: { sessionID: string; delivery?: "steer" | "queue"; text: string },
      options?: { signal?: AbortSignal },
    ): Promise<unknown> | unknown;
  };
}

export interface SteerCallContext {
  sessionID?: string;
  id?: string;
  callID?: string;
  signal?: AbortSignal;
}

interface SteerRegistry {
  /** Accepted by `execute.before`, not yet delivered by the tool; first in, first out. */
  pending: Map<string, PendingSteer[]>;
  /** Count of steered calls whose `execute.after` must leave the running worker alone. */
  afterSteer: Map<string, number>;
  /** When each `afterSteer` key was last registered. */
  seenAt: Map<string, number>;
}

const steers = new WeakMap<object, SteerRegistry>();

/** The child is part of the key because Code Mode calls can share one call ID. */
function steerKey(sessionID: string | undefined, callID: string | undefined, childID: string): string {
  return JSON.stringify([sessionID ?? "", callID ?? "", childID]);
}

function takeSteer(pending: SteerRegistry["pending"], key: string): PendingSteer | undefined {
  const queue = pending.get(key);
  const steer = queue?.shift();
  if (queue?.length === 0) pending.delete(key);
  return steer;
}

function dropMark({ afterSteer, seenAt }: SteerRegistry, key: string): void {
  const count = afterSteer.get(key) ?? 0;
  if (count > 1) afterSteer.set(key, count - 1);
  else {
    afterSteer.delete(key);
    seenAt.delete(key);
  }
}

function forgetKey({ pending, afterSteer, seenAt }: SteerRegistry, key: string): void {
  pending.delete(key);
  afterSteer.delete(key);
  seenAt.delete(key);
}

/** Forgets steers whose tool or `execute.after` never came. */
function sweepSteers(registry: SteerRegistry): void {
  const cutoff = Date.now() - STEER_STALE_MS;
  for (const [key, queue] of registry.pending) {
    while (queue.length > 0 && (queue[0]!.queuedAt ?? 0) < cutoff) {
      queue.shift();
      dropMark(registry, key);
    }
    if (queue.length === 0) registry.pending.delete(key);
  }
  for (const [key, at] of registry.seenAt) if (at < cutoff) forgetKey(registry, key);
}

function trimSteers(registry: SteerRegistry): void {
  const { pending, afterSteer } = registry;
  let total = 0;
  for (const queue of pending.values()) total += queue.length;
  for (; total > MAX_PENDING_STEERS; total -= 1) {
    const key = pending.keys().next().value!;
    takeSteer(pending, key);
    dropMark(registry, key);
  }
  // Delivered calls still awaiting `execute.after` go before any undelivered one.
  for (const key of afterSteer.keys()) {
    if (afterSteer.size <= MAX_PENDING_STEERS) break;
    if (!pending.has(key)) forgetKey(registry, key);
  }
}

export function registerPendingSteer(
  effortState: object,
  event: { id?: string; callID?: string },
  entry: PendingSteer,
): void {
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
export function queueSteer(
  host: {
    ctx: SteerContext;
    effortState: object;
    getChildReuseState?: (childID: string) => ChildReuseState | undefined;
  },
  event: { id?: string; callID?: string },
  { childID, note }: { childID: string; note: string },
  request: { agent: string; sessionID: string; prompt: string; text: string },
): void {
  const { agent, sessionID, prompt, text: steerText } = request;
  if (typeof host.ctx.session?.prompt !== "function") {
    throw new Error(
      `Session ${childID} (${agent}) is still active and cannot be steered on this host; ` +
        `wait for it to finish instead of starting a duplicate worker.`,
    );
  }
  if (!prompt.trim()) throw new Error(`Cannot steer active ${agent} (${childID}) with an empty prompt.`);
  const checkActive = () => host.getChildReuseState?.(childID);
  registerPendingSteer(host.effortState, event, {
    childID, agent, note, sessionID, text: steerText, checkActive, supervised: checkActive()?.active === true,
  });
}

/**
 * A supervisor that never saw the child running (disabled, or not started yet)
 * reports it inactive; that only counts once no pending call holds the child.
 */
function hasEnded(effortState: object, steer: PendingSteer): boolean {
  const state = steer.checkActive?.();
  if (!state) return false;
  if (state.deleted || state.interrupted) return true;
  return !state.active && (steer.supervised === true || !isChildTracked(effortState, steer.childID));
}

/** Delivers the steer queued for this `oc_delegate` call; `undefined` when there is none. */
export async function executePendingSteer(
  effortState: object | undefined,
  ctx: SteerContext | undefined,
  input: unknown,
  context?: SteerCallContext,
  onSteered?: (sessionID: string) => void,
) {
  const registry = effortState && steers.get(effortState);
  const childID = isRecord(input) ? text(input.sessionID) : undefined;
  if (!registry || !childID) return undefined;
  const key = steerKey(context?.sessionID, context?.id ?? context?.callID, childID);
  sweepSteers(registry);
  const steer = takeSteer(registry.pending, key);
  if (!steer) return undefined;
  const signal = context?.signal;
  if (signal?.aborted) throw new DOMException("The steering call was aborted.", "AbortError");
  if (hasEnded(effortState, steer)) {
    throw new Error(`Target ${steer.agent} (${steer.childID}) is no longer active; delegate again instead of steering.`);
  }
  const target = `active ${steer.agent} (${steer.childID})`;
  try {
    if (typeof ctx?.session?.prompt !== "function") throw new Error("the host cannot steer sessions");
    const message = { sessionID: steer.childID, delivery: "steer" as const, text: steer.text };
    await ctx.session.prompt(message, signal ? { signal } : undefined);
  } catch (error) {
    if (signal?.aborted || (error as { name?: unknown } | null)?.name === "AbortError") throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to steer ${target}: ${reason} — wait for it to finish or inspect its status before retrying.`,
      { cause: error },
    );
  }
  if (steer.sessionID) {
    const state = effortState as DelegationWorkerStateLike;
    safeCall(() =>
      state.recordActivity?.(steer.sessionID, {
        kind: "delegation",
        label: steer.note,
        roleId: steer.agent,
        status: "steered",
      }),
    );
  }
  safeCall(() => onSteered?.(steer.sessionID));
  return {
    content:
      `Delivered steering update to active ${steer.agent} session ${steer.childID} (delivery: steer). ` +
      `No duplicate worker was started; wait for ${steer.childID} to finish before reading outputs or sending another task.`,
    metadata: { title: `Steered ${steer.agent}`, steered: true, sessionID: steer.childID, agent: steer.agent },
  };
}

/** True once for a steered call, which neither started a worker nor ends one. */
export function consumeSteeredAfterCall(
  effortState: object,
  event: { tool: string; sessionID: string; id?: string; callID?: string; input?: unknown; result?: unknown },
): boolean {
  // A host may report either name for a rewritten call.
  if (event.tool !== "oc_delegate" && event.tool !== "subagent") return false;
  const marked =
    isRecord(event.result) && isRecord(event.result.metadata) && event.result.metadata.steered === true;
  const registry = steers.get(effortState);
  const childID = isRecord(event.input) ? text(event.input.sessionID) : undefined;
  if (!registry || !childID) return marked;
  const key = steerKey(event.sessionID, event.id ?? event.callID, childID);
  const count = registry.afterSteer.get(key);
  if (!count) return marked;
  dropMark(registry, key);
  // Drops the steer of a call that ended without ever delivering it.
  if ((registry.pending.get(key)?.length ?? 0) >= count) takeSteer(registry.pending, key);
  return true;
}

/**
 * Resolves host facts, then returns a synchronous decision. Call it in the same
 * tick as `trackDelegatedWorker` so parallel calls cannot both claim one child.
 */
export async function prepareReuseGate(input: ReuseGateInput): Promise<() => ReuseDecision> {
  const { ctx, effortState, childID, requestedAgent } = input;
  const { lookup, done } = hostLookup(ctx);
  let facts: Awaited<ReturnType<typeof lookupFacts>>;
  try {
    facts = await lookupFacts(input, lookup);
  } finally {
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
export async function sessionAgentOf(ctx: ReuseGateInput["ctx"], sessionID: string): Promise<string> {
  const { lookup, done } = hostLookup(ctx);
  try {
    const record = sessionID ? await lookup(sessionID) : undefined;
    return text(record?.agent) ?? text(record?.agentID) ?? "";
  } finally {
    done();
  }
}

/** Session records under one shared deadline; call `done` when finished. */
function hostLookup(ctx: ReuseGateInput["ctx"]): { lookup: Lookup; done(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), LOOKUP_DEADLINE_MS);
    timer.unref?.();
  });
  const lookup: Lookup = async (sessionID) => {
    try {
      const raw = await Promise.race([
        Promise.resolve().then(() => ctx.session?.get({ sessionID })),
        deadline,
      ]);
      const record = isRecord(raw) && isRecord(raw.data) ? raw.data : raw;
      // Only a record for the requested session is definitive.
      return isRecord(record) && record.id === sessionID ? record : undefined;
    } catch {
      return undefined;
    }
  };
  return { lookup, done: () => clearTimeout(timer) };
}
