export interface CampaignWorker {
    childSessionID: string;
    agent: string;
    workerKey: string;
    taskSummary?: string;
    startedAt: string;
    councilId?: string;
    producedFiles?: string[];
}
export interface VerifiedDeliverable {
    path: string;
    agent: string;
    verifiedAt: string;
    sizeBytes?: number;
}
export interface InterruptedWorker {
    childSessionID: string;
    agent: string;
    reason: string;
    producedFiles: string[];
    recordedAt: string;
}
export interface DirectorFailure {
    failureClass: string;
    summary: string;
    at: string;
    activeWorkerCount: number;
}
export interface FallbackState {
    active: boolean;
    primaryModel?: string;
    activeModel?: string;
    reason?: string;
    untilMs?: number;
    /** Ownership, so a reload can still return this session to its primary. */
    sessionID?: string;
    agent?: string;
    switchedAt?: number;
}
export interface CampaignContinuityRecord {
    rootSessionID: string;
    activeProject?: string;
    councilId?: string;
    activeWorkers: CampaignWorker[];
    verifiedDeliverables: VerifiedDeliverable[];
    interruptedWorkers: InterruptedWorker[];
    /** Workers that finished while nobody was listening; they must not be relaunched. */
    completedWorkers: InterruptedWorker[];
    /** Active fallbacks by session, so a child's switch never overwrites the Director's. */
    fallbacks?: FallbackState[];
    directorFailure?: DirectorFailure;
    fallbackState?: FallbackState;
    interruptStamps: Record<string, number>;
    updatedAt: string;
}
/** Resolve `undefined` only for a session the host does not know; throw when the lookup itself fails. */
export type SessionProbe = (sessionID: string) => Promise<{
    id?: string;
    status?: string;
    active?: boolean;
    deleted?: boolean;
} | undefined>;
export type ProbeOutcome = "running" | "completed" | "interrupted" | "unknown";
export interface CampaignEntryLike {
    put?(input: {
        sessionID: string;
        key: string;
        value: unknown;
    }): unknown;
    remove?(input: {
        sessionID: string;
        key: string;
    }): unknown;
}
export declare const CAMPAIGN_ENTRY_KEY = "oc-studio-campaign";
export declare const CAMPAIGN_NOTE_MAX_BYTES = 2048;
export declare const MAX_ACTIVE = 16;
export declare const MAX_VERIFIED = 24;
export declare const MAX_INTERRUPTED = 8;
export declare const MAX_STAMPS = 32;
export declare const MAX_FALLBACKS = 8;
/** Bounded single-line text; undefined when there is nothing to keep. */
export declare function text(value: unknown, max?: number): string | undefined;
export declare const files: (value: unknown) => string[];
export declare function parseWorker(item: Record<string, unknown>, startedAt?: string): CampaignWorker | undefined;
export declare function parseDeliverable(item: Record<string, unknown>, at?: string): VerifiedDeliverable | undefined;
export declare function parseFailure(value: unknown): DirectorFailure | undefined;
export declare function parseFallback(value: unknown): FallbackState | undefined;
/** Tracks each session's switch; the displayed state stays the Director's while its own is active. */
export declare function applyFallback(record: CampaignContinuityRecord, next: FallbackState | undefined): void;
/** The inactive form of a child's saved switch, so a reload does not revive a finished session. */
export declare function retiredFallback(record: CampaignContinuityRecord | undefined, sessionID: string): FallbackState | undefined;
/** Only the root and children still running get their switch back after a reload. */
export declare function restorableFallbacks(record: CampaignContinuityRecord): FallbackState[];
export declare function emptyRecord(rootSessionID: string): CampaignContinuityRecord;
/** Stored data is re-validated field by field. */
export declare function parseRecord(rootSessionID: string, value: unknown): CampaignContinuityRecord;
/** Moves a worker from active to one of the bounded notice lists. */
export declare function interrupt(record: CampaignContinuityRecord, worker: CampaignWorker, reason: string, produced: string[], at: string, into?: "interruptedWorkers" | "completedWorkers"): void;
/**
 * A success supersedes the notice left when this worker's status could not be read, and
 * the alerts its agent already had when it started. Later ones belong to other work.
 */
export declare function settleWorker(record: CampaignContinuityRecord, childSessionID: string, unknownReason: string): void;
export type CampaignDetailLists = Partial<Pick<CampaignContinuityRecord, "verifiedDeliverables" | "interruptedWorkers" | "completedWorkers">>;
/** Claimed paths are model text: never repeat a host directory layout in labels or logs. */
export declare function displayPath(path: string, workspaceDir: string): string;
/** Copies of the bounded lists for display, with every file path passed through `show`. */
export declare function detailLists(lists: CampaignDetailLists, show?: (path: string) => string): CampaignDetailLists;
/** File check for a background worker's reply, with the rules of the foreground receipt. */
export declare function verifyBackgroundClaimReceipt(input: {
    finalText: string;
    workspaceDir: string;
    agent: string;
    roles: Record<string, unknown>;
    producedFiles?: string[];
}): Promise<{
    verifiedPaths: Array<{
        path: string;
        sizeBytes: number;
    }>;
    missingPaths: string[];
}>;
/** A failed, slow or status-less lookup is `unknown`, so live work is never discarded on a guess. */
export declare function probeOutcome(getSession: SessionProbe, sessionID: string, timeoutMs: number): Promise<ProbeOutcome>;
/** Deterministic compact form of a record; undefined when there is no campaign to resume. */
export declare function buildCampaignNote(record: CampaignContinuityRecord): Record<string, unknown> | undefined;
/** Serialized per-root writer: at most one put or remove per root is in flight. */
export declare class CampaignEntryChannel {
    private readonly entryOf;
    private readonly channels;
    constructor(entryOf: () => CampaignEntryLike | undefined);
    /** Marks a note a previous plugin instance may have left, so emptying the campaign retracts it. */
    adopt(sessionID: string, record: CampaignContinuityRecord): void;
    sync(sessionID: string, record: CampaignContinuityRecord): void;
    flush(): Promise<void>;
    /** Removes the host entry after any write in flight. */
    remove(sessionID: string): Promise<void>;
    removeInstalled(): Promise<void>;
    private channelOf;
    private write;
    private removeEntry;
}
//# sourceMappingURL=campaign-continuity-entry.d.ts.map