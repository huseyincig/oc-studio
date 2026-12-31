import { createWorkerKey } from "./delegation-workers-model.js";
import type { DelegationCallEventLike, DelegationWorkerStateLike, WorkerChangeHandler, WorkerReleaseOptions as BaseReleaseOptions, WorkerTrackingOptions } from "./delegation-workers-model.js";
export { createWorkerKey };
export type { DelegationCallEventLike, DelegationWorkerStateLike, WorkerChangeHandler, WorkerTrackingOptions, };
export interface WorkerReleaseOptions extends BaseReleaseOptions {
    /** Kept only when the worker completed. */
    resultExcerpt?: string;
}
export declare function rollbackTrackedCall(event: object): void;
/** Adds something to undo if a tracked call is refused; call it after tracking. */
export declare function onTrackedCallRollback(event: object, undo: () => void): void;
/** Records an active delegated worker and remembers its call for `execute.after`. */
export declare function trackDelegatedWorker(effortState: object, event: DelegationCallEventLike, agent: string, childSessionID?: string, optionsOrCallback?: WorkerTrackingOptions | WorkerChangeHandler): string | undefined;
/** Models of this session's pending or running seats in one council round. */
export declare function runningSeatModels(effortState: object, sessionID: string, round: string): string[];
/** The one round shared by every running, not yet bound worker of the seat `agent`. */
export declare function pendingUnboundSeatRound(effortState: object, agent: string): string | undefined;
/** Running workers of one role in every session; a child tracked twice counts once. */
export declare function activeWorkerCount(effortState: object, agent: string): number;
/** True while any session has a delegated worker that has not been released. */
export declare function hasTrackedWorkers(effortState: object): boolean;
/** True while a pending call or a supervised worker detail binds this child session. */
export declare function isChildTracked(effortState: object, childSessionID: string): boolean;
/** True when a pending call or a supervised worker detail binds this child session to `agent`. */
export declare function isTrackedChildOf(effortState: object, childSessionID: string, agent: string): boolean;
/** The calling role: the event's agent, else the role its tracked child session was launched as. */
export declare function callerRoleOf(event: {
    agent?: string;
    sessionID?: string;
}, effortState: object): string | undefined;
/** The effort tier a running delegated child was launched with. */
export declare function delegatedEffortOf(effortState: object, childSessionID: string): string | undefined;
/** The session that launched a running delegated child. */
export declare function delegatingSessionOf(effortState: object, childSessionID: string): string | undefined;
/** Removes the tracked worker for a completed or failed delegated call. */
export declare function releaseDelegatedWorker(effortState: object, event: DelegationCallEventLike, optionsOrCallback?: WorkerReleaseOptions | WorkerChangeHandler): string | undefined;
/**
 * Binds an asynchronously launched child session to its tracked worker instead of
 * releasing it. The worker then lives until the child session itself ends.
 */
export declare function attachDelegatedChild(effortState: object, event: DelegationCallEventLike, childSessionID: string, onWorkerChange?: WorkerChangeHandler): string | undefined;
/** Forgets an earlier terminal status when a (resumed) session starts executing again. */
export declare function noteDelegatedChildStarted(effortState: object, childSessionID: string): void;
/** Releases background workers bound to a child session that ended; returns their parent sessions. */
export declare function releaseBackgroundChild(effortState: object, childSessionID: string, status: string, onWorkerChange?: WorkerChangeHandler): string[];
/**
 * Cleans up a session whose execution ended while keeping workers whose child
 * session is still running. Returns `false` when nothing has to be kept, so the
 * caller can clear the whole session.
 */
export declare function releaseIdleSessionWorkers(effortState: object, sessionID: string, status: string, isChildActive: (childSessionID: string) => boolean): boolean;
/** Drops all pending delegation tracker state for a cleared or deleted session. */
export declare function clearDelegationWorkerTracking(effortState: object, sessionID: string): void;
//# sourceMappingURL=delegation-workers.d.ts.map