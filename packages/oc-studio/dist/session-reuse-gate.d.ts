import type { ChildReuseState, ReuseDecision } from "./session-reuse-fitness.js";
export interface ReuseGateInput {
    ctx: {
        session?: {
            get(input: {
                sessionID: string;
            }): Promise<unknown> | unknown;
        };
    };
    effortState: object;
    childID: string;
    requestedAgent: string;
    callerSessionID: string;
    getChildReuseState?: (childID: string) => ChildReuseState | undefined;
}
type SessionRecord = Record<string, unknown>;
/** Turns a `fresh` decision into a new-session call and records it in the feed. */
export declare function applyReuseDecision(decision: ReuseDecision, input: SessionRecord, effortState: object, sessionID: string, agent: string): void;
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
        prompt?(input: {
            sessionID: string;
            delivery?: "steer" | "queue";
            text: string;
        }, options?: {
            signal?: AbortSignal;
        }): Promise<unknown> | unknown;
    };
}
export interface SteerCallContext {
    sessionID?: string;
    id?: string;
    callID?: string;
    signal?: AbortSignal;
}
export declare function registerPendingSteer(effortState: object, event: {
    id?: string;
    callID?: string;
}, entry: PendingSteer): void;
/** Queues a steer for the tool to deliver, or refuses when the host cannot steer. */
export declare function queueSteer(host: {
    ctx: SteerContext;
    effortState: object;
    getChildReuseState?: (childID: string) => ChildReuseState | undefined;
}, event: {
    id?: string;
    callID?: string;
}, { childID, note }: {
    childID: string;
    note: string;
}, request: {
    agent: string;
    sessionID: string;
    prompt: string;
    text: string;
}): void;
/** Delivers the steer queued for this `oc_delegate` call; `undefined` when there is none. */
export declare function executePendingSteer(effortState: object | undefined, ctx: SteerContext | undefined, input: unknown, context?: SteerCallContext, onSteered?: (sessionID: string) => void): Promise<{
    content: string;
    metadata: {
        title: string;
        steered: boolean;
        sessionID: string;
        agent: string;
    };
} | undefined>;
/** True once for a steered call, which neither started a worker nor ends one. */
export declare function consumeSteeredAfterCall(effortState: object, event: {
    tool: string;
    sessionID: string;
    id?: string;
    callID?: string;
    input?: unknown;
    result?: unknown;
}): boolean;
/**
 * Resolves host facts, then returns a synchronous decision. Call it in the same
 * tick as `trackDelegatedWorker` so parallel calls cannot both claim one child.
 */
export declare function prepareReuseGate(input: ReuseGateInput): Promise<() => ReuseDecision>;
/** The agent the host records for a session, or "" when it cannot say. */
export declare function sessionAgentOf(ctx: ReuseGateInput["ctx"], sessionID: string): Promise<string>;
export {};
//# sourceMappingURL=session-reuse-gate.d.ts.map