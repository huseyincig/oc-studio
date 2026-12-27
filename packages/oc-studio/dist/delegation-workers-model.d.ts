import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import type { ActivityEntryInput, WorkerDetail, WorkerDetailInput, WorkerDetailPatch } from "./worker-activity.js";
/** Optional callback receiving worker lifecycle changes (best-effort). */
export type WorkerChangeHandler = (event: WorkerUpdatedEvent) => unknown;
/** Optional metadata captured when a delegated worker starts. */
export interface WorkerTrackingOptions {
    onWorkerChange?: WorkerChangeHandler;
    model?: string;
    variant?: string;
    effort?: string;
    parentId?: string;
    seatLabel?: string;
    seatRound?: string;
    seatLens?: string;
    councilId?: string;
}
/** Optional release behavior overriding status or callback. */
export interface WorkerReleaseOptions {
    onWorkerChange?: WorkerChangeHandler;
    status?: string;
    endedAt?: string;
    durationMs?: number;
    failureClass?: string;
    errorSummary?: string;
}
/** Minimal effort-state surface needed for active delegated worker tracking. */
export interface DelegationWorkerStateLike {
    addWorker?(sessionID: string, workerID: string): unknown;
    trackWorker?(sessionID: string, workerID: string): unknown;
    removeWorker?(sessionID: string, workerID: string): unknown;
    upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
    removeWorkerDetail?(sessionID: string, workerID: string, patch?: WorkerDetailPatch): unknown;
    recordActivity?(sessionID: string, entry: ActivityEntryInput): unknown;
}
/** Structural view of an event that starts or ends a delegated tool call. */
export interface DelegationCallEventLike {
    sessionID: string;
    id?: string;
    callID?: string;
    childSessionID?: string;
    status?: string;
    input?: unknown;
    onWorkerChange?: WorkerChangeHandler;
}
export interface PendingWorker {
    sessionID: string;
    workerKey: string;
    callKey?: string;
    agent: string;
    childSessionID?: string;
    startedAt: string;
    /** Set when the host launched the child asynchronously; its own terminal event releases it. */
    background?: boolean;
    model?: string;
    effort?: string;
    seatRound?: string;
    councilId?: string;
    taskSummary?: string;
    promptPrint?: string;
}
export interface WorkerTracker {
    byCall: Map<string, PendingWorker>;
    /** Call keys shared by several workers, which therefore name none of them. */
    ambiguous: Set<string>;
    bySession: Map<string, PendingWorker[]>;
    /** Recently ended sessions, so a child that ends before `execute.after` is not left running. */
    finished: Map<string, string>;
}
export declare const MAX_FINISHED_CHILDREN = 200;
export declare const trackers: WeakMap<object, WorkerTracker>;
export declare function trackerFor(state: object): WorkerTracker;
export declare function callIDOf(event: DelegationCallEventLike): string | undefined;
export declare function roleOf(event: DelegationCallEventLike): string | undefined;
export declare function childSessionIDOf(event: DelegationCallEventLike): string | undefined;
export declare function safeCall(action: (() => unknown) | undefined): void;
export declare function normalizeTrackingOptions(value: WorkerTrackingOptions | WorkerChangeHandler | undefined): WorkerTrackingOptions;
export declare function normalizeReleaseOptions(value: WorkerReleaseOptions | WorkerChangeHandler | undefined): WorkerReleaseOptions;
export declare function notifyWorker(sessionID: string, workerId: string, roleId: string, status: string, callback: WorkerChangeHandler | undefined): void;
export declare function taskSummaryOf(input: unknown): string | undefined;
/** Compact identity of a call's prompt, without the warning the runtime appends after tracking. */
export declare function promptPrintOf(input: unknown): string | undefined;
/** Builds a unique worker key so parallel same-role workers never collapse. */
export declare function createWorkerKey(agent: string, childSessionID?: string, callID?: string): string;
/**
 * Folds the watchdog's provisional `role:child` rows into the tracked call row
 * of the same run, so one delegation is never counted twice.
 */
export declare function collapseShadowRows(rows: WorkerDetail[]): WorkerDetail[];
/** Records a new worker's call. A reused call ID never replaces the earlier entry. */
export declare function registerWorker(tracker: WorkerTracker, entry: PendingWorker, callID: string | undefined): void;
/** Forgets the call keys of one session that no remaining worker uses. */
export declare function pruneCalls(tracker: WorkerTracker, sessionID: string): void;
/** The one candidate, told apart by its task if need be; never a guess by list order. */
export declare function soleWorker(candidates: PendingWorker[], input: unknown): PendingWorker | undefined;
/** The worker a background launch belongs to; one bound to another child is never taken over. */
export declare function attachTargetOf(tracker: WorkerTracker, event: DelegationCallEventLike, childSessionID: string): PendingWorker | undefined;
/**
 * Binds the child the host named for one delegation call. An entry already bound
 * to another child is left alone, as Code Mode children share one call ID.
 */
export declare function bindChildToCall(effortState: object, parentSessionID: string, callID: string, childSessionID: string): boolean;
/** Tracks a background child found still running after a reload, so its terminal event releases it. */
export declare function adoptBackgroundWorker(effortState: object, sessionID: string, worker: {
    workerKey: string;
    agent: string;
    childSessionID: string;
    startedAt: string;
    councilId?: string;
}): void;
export declare function removeEntry(list: PendingWorker[], entry: PendingWorker): void;
export declare function detailOf(effortState: object, entry: PendingWorker): WorkerDetailInput | undefined;
//# sourceMappingURL=delegation-workers-model.d.ts.map