import type { CampaignContinuityRecord, CampaignDetailLists, CampaignEntryLike, CampaignWorker, DirectorFailure, FallbackState, SessionProbe } from "./campaign-continuity-entry.js";
import type { StorageLike } from "./effort-state.js";
export { verifyBackgroundClaimReceipt } from "./campaign-continuity-entry.js";
export type { CampaignContinuityRecord, CampaignWorker, DirectorFailure, FallbackState, InterruptedWorker, SessionProbe, VerifiedDeliverable, } from "./campaign-continuity-entry.js";
export interface CampaignSnapshot extends CampaignDetailLists {
    activeProject?: string;
    verifiedCount: number;
    interruptedCount: number;
    directorFailure?: DirectorFailure;
    fallbackState?: FallbackState;
    reconciledAt?: string;
}
export interface ReconcileHandlers {
    onReadoptedWorker?(worker: CampaignWorker, rootSessionID: string): unknown;
    onSettledWorker?(worker: CampaignWorker, outcome: "completed" | "interrupted", rootSessionID: string): unknown;
}
export interface ReconcileResult {
    rootSessionID: string;
    readopted: string[];
    completed: string[];
    interrupted: string[];
    unknown: string[];
}
export interface CampaignContinuityOptions {
    storage?: StorageLike;
    entry?: () => CampaignEntryLike | undefined;
    now?: () => number;
    probeTimeoutMs?: number;
    /** Backoff before each re-probe of a worker with an unknown status. */
    retryDelaysMs?: readonly number[];
}
export declare function continuityStorageKey(rootSessionID: string): string;
export declare class CampaignContinuity {
    private readonly storage;
    private readonly entries;
    private readonly now;
    private readonly probeTimeoutMs;
    private readonly retryDelaysMs;
    private readonly retryTimers;
    private readonly roots;
    private readonly forgotten;
    private readonly pending;
    private index;
    private indexTail;
    private disposed;
    constructor(options?: CampaignContinuityOptions);
    setActiveProject(root: string, project: string | undefined): Promise<void>;
    setCouncil(root: string, councilId: string | undefined): Promise<void>;
    workerStarted(root: string, worker: Omit<CampaignWorker, "startedAt"> & {
        startedAt?: string;
    }): Promise<void>;
    workerSettled(root: string, childSessionID: string): Promise<void>;
    workerInterrupted(root: string, childSessionID: string, reason: string, producedFiles?: string[]): Promise<void>;
    addVerifiedDeliverables(root: string, items: Array<{
        path: string;
        agent: string;
        sizeBytes?: number;
    }>): Promise<void>;
    /** Records a terminal Director failure; running children are deliberately left alone. */
    recordDirectorFailure(root: string, failure: {
        failureClass: string;
        summary: string;
    }): Promise<void>;
    /** `turnStartedAt` marks a successful turn, which supersedes the interruptions recorded before it. */
    clearDirectorFailure(root: string, turnStartedAt?: number): Promise<void>;
    setFallbackState(root: string, state: FallbackState | undefined): Promise<void>;
    /** Keeps watchdog retry budgets across reloads; `undefined` clears one. */
    setInterruptStamp(root: string, key: string, stamp: number | undefined): Promise<void>;
    getRecord(root: string): Promise<CampaignContinuityRecord | undefined>;
    /** Read-only view for the GUI. */
    getSnapshot(root: string): Promise<CampaignSnapshot | undefined>;
    /** Startup and stream-reconnect pass over one root; concurrent calls share it. */
    reconcileRoot(root: string, getSession: SessionProbe, handlers?: ReconcileHandlers): Promise<ReconcileResult>;
    private pass;
    reconcileActiveWorkers(getSession: SessionProbe, handlers?: ReconcileHandlers): Promise<ReconcileResult[]>;
    activeRoots(): Promise<string[]>;
    /** The root session was deleted: drop its stored record and its instructions entry. */
    forgetSession(root: string): Promise<void>;
    flush(): Promise<void>;
    /** Entries are kept by default, so a reloaded plugin finds the host notes still in place. */
    dispose(options?: {
        preserveEntries?: boolean;
    }): Promise<void>;
    private cancelRetry;
    private scheduleRetry;
    private timestamp;
    private track;
    private stateOf;
    private evictCached;
    private load;
    /** Reads the stored record once; a failed read is retried by the next call. */
    private hydrate;
    private apply;
    private change;
    private commit;
    /** Index operations run in order; nothing is written until the stored index was read. */
    private queueIndex;
    private touchIndex;
    private reconcile;
}
//# sourceMappingURL=campaign-continuity.d.ts.map