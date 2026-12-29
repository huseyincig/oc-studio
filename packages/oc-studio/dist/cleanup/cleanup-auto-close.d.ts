import type { Evidence } from "./cleanup-evidence.js";
import type { ProvenanceStore } from "./cleanup-provenance.js";
import type { CleanupCandidate, ProjectRecord, ProjectTarget, ScratchRoot } from "./cleanup-types.js";
export interface AutoCloseResult {
    ran: boolean;
    reclaimedCount: number;
    reclaimedBytes: number;
    skipped: Array<{
        path: string;
        reason: string;
    }>;
    errors: Array<{
        path: string;
        reason: string;
    }>;
    blockers: string[];
    /** Something is still using the project, or the pass was cut short, so try again later. */
    busy: boolean;
}
export interface AutoCloseOptions {
    /** Restricts the close to scratch this session's delegations created. */
    sessionID?: string;
    signal?: AbortSignal;
}
export interface AutoCloseDeps {
    store: ProvenanceStore;
    now: () => number;
    retentionMs: number;
    activity: (project: ProjectTarget) => string | undefined;
    inspect: (project: ProjectTarget, anomalies: string[], minAgeMs: number) => Promise<{
        record: ProjectRecord | undefined;
        candidates: CleanupCandidate[];
        blockers: string[];
        evidence: Evidence;
    }>;
    tidy: (project: ProjectTarget, emptied: readonly string[], owned: (root: ScratchRoot) => boolean) => Promise<void>;
}
/** The normal state of a campaign that is still being worked on. */
export declare const NOT_DELIVERED = "project has no finished deliverables yet";
export declare function autoCloseProject(deps: AutoCloseDeps, workspaceRoot: string, projectId: string, options?: AutoCloseOptions): Promise<AutoCloseResult>;
//# sourceMappingURL=cleanup-auto-close.d.ts.map