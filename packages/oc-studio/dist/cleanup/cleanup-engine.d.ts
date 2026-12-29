import type { AutoCloseOptions } from "./cleanup-auto-close.js";
import type { ProvenanceStore } from "./cleanup-provenance.js";
export interface CleanupEngineOptions {
    store: ProvenanceStore;
    /** Why the project may be in use right now, or undefined when nothing is. */
    getActivity: (projectRoot: string) => string | undefined;
    /** Settles scratch roots whose worker is gone; only called while nothing is active. */
    settleStale?: (projectRoot: string) => Promise<void>;
    minAgeMs?: number;
    retentionDays?: number;
    now?: () => number;
}
export interface Failure {
    path: string;
    reason: string;
}
export declare function createCleanupEngine(options: CleanupEngineOptions): {
    /** Deletes a closed project's verified scratch; reports instead of throwing. */
    autoClose(workspaceRoot: string, projectId: string, how?: AutoCloseOptions): Promise<import("./cleanup-auto-close.js").AutoCloseResult>;
    plan(workspaceRoot: string, projectId: string): Promise<{
        action: "plan";
        planId: `${string}-${string}-${string}-${string}-${string}`;
        projectId: string;
        projectRoot: string;
        rootDev: string;
        rootIno: string;
        readOnly: string[];
        counts: {
            PROTECT: number;
            QUARANTINE: number;
            REVIEW: number;
        };
        bytes: {
            PROTECT: number;
            QUARANTINE: number;
            REVIEW: number;
        };
        candidates: {
            path: string;
            class: import("./cleanup-types.js").CandidateClass;
            reason: string;
            bytes: number;
            callId?: string;
        }[];
        omitted: number;
        quarantine: {
            quarantineId: string;
            path: string;
            bytes: number;
            expired: boolean;
        }[];
        note: string;
    }>;
    apply(workspaceRoot: string, projectId: string, planId: string): Promise<{
        action: "apply";
        projectId: string;
        quarantinedCount: number;
        quarantinedBytes: number;
        reclaimedBytes: number;
        protectedCount: number;
        reviewCount: number;
        quarantine: {
            quarantineId: string;
            path: string;
        }[];
        skipped: Failure[];
        errors: Failure[];
        note: string;
    }>;
    restore(workspaceRoot: string, projectId: string, quarantineId: string): Promise<{
        action: "restore";
        projectId: string;
        quarantineId: string;
        path: string;
        restored: boolean;
        reason?: string | undefined;
        note: string;
    }>;
    purge(workspaceRoot: string, projectId: string, planId: string): Promise<{
        action: "purge";
        projectId: string;
        purgedCount: number;
        reclaimedBytes: number;
        skipped: Failure[];
        note: string;
    }>;
};
export type CleanupEngine = ReturnType<typeof createCleanupEngine>;
//# sourceMappingURL=cleanup-engine.d.ts.map