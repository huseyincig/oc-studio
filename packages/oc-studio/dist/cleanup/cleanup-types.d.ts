/** Contracts, schema and bounds of the Director-only `oc_cleanup` tool. */
export declare const OC_CLEANUP_TOOL_NAME = "oc_cleanup";
export declare const CLEANUP_ACTIONS: readonly ["plan", "apply", "restore", "purge"];
export type CleanupAction = (typeof CLEANUP_ACTIONS)[number];
export declare const OC_CLEANUP_INPUT_SCHEMA: {
    readonly type: "object";
    readonly additionalProperties: false;
    readonly required: readonly ["action", "projectId"];
    readonly properties: {
        readonly action: {
            readonly type: "string";
            readonly enum: readonly ["plan", "apply", "restore", "purge"];
        };
        readonly projectId: {
            readonly type: "string";
            readonly minLength: 1;
            readonly maxLength: 200;
            readonly description: "<slug>, or <client>:<slug>.";
        };
        readonly planId: {
            readonly type: "string";
            readonly minLength: 1;
            readonly maxLength: 64;
            readonly description: "From plan; required by apply and purge.";
        };
        readonly quarantineId: {
            readonly type: "string";
            readonly minLength: 1;
            readonly maxLength: 64;
            readonly description: "From plan or apply; required by restore.";
        };
    };
};
export declare const WORK_DIR = ".oc-work";
export declare const QUARANTINE_DIR = ".quarantine";
export declare const LOCK_NAME = ".cleanup.lock";
export declare const CLEANUP_LIMITS: {
    readonly maxScanEntries: 20000;
    readonly maxDepth: 16;
    readonly maxFileBytes: number;
    readonly maxHashBytes: number;
    readonly maxRootsPerProject: 128;
    readonly maxQuarantineEntries: 1000;
    readonly maxPlans: 32;
    readonly planTtlMs: number;
    readonly maxListed: 100;
    readonly minAgeMs: 5000;
    readonly retentionDays: 7;
};
export declare const EXTERNAL_WRITER_NOTE = "Writers outside this OpenCode process cannot be ruled out.";
export declare class CleanupRefusal extends Error {
    constructor(message: string);
}
export interface ProjectTarget {
    projectId: string;
    /** Workspace-relative project folder. */
    relative: string;
    /** Canonical project folder. */
    root: string;
    dev: string;
    ino: string;
    workspaceRoot: string;
}
export interface FileIdentity {
    dev: string;
    ino: string;
    size: number;
    mtimeMs: number;
    ctimeNs: string;
    sha256: string;
}
export interface QuarantineEntry {
    id: string;
    /** Project-relative path the file was moved from. */
    originRel: string;
    name: string;
    dev: string;
    ino: string;
    size: number;
    sha256: string;
    quarantinedAt: number;
}
/** Journalled before a rename or unlink and cleared after it. */
export interface PendingIntent {
    op: "quarantine" | "restore" | "purge";
    quarantineId: string;
    quarantineName: string;
    originRel: string;
    dev: string;
    ino: string;
    size: number;
    sha256: string;
    at: number;
}
/** One plugin-created `.oc-work/<callId>/` folder. */
export interface ScratchRoot {
    callId: string;
    projectId: string;
    canonicalProjectRoot: string;
    rootDev: string;
    rootIno: string;
    childSessionId?: string;
    createdAt: number;
    /** "orphaned": no owner can be confirmed, so its files are only reported. */
    state: "active" | "terminal" | "orphaned";
    quarantineEntries: QuarantineEntry[];
    pendingIntent?: PendingIntent;
}
export interface ProjectRecord {
    version: 1;
    canonicalProjectRoot: string;
    roots: ScratchRoot[];
}
export type CandidateClass = "PROTECT" | "QUARANTINE" | "REVIEW";
export interface CleanupCandidate {
    /** Project-relative, forward slashes. */
    path: string;
    class: CandidateClass;
    reason: string;
    bytes: number;
    callId?: string;
    identity?: FileIdentity;
}
export interface ScratchPlan {
    project: ProjectTarget;
    callId: string;
    /** Added to the specialist's assignment. */
    line: string;
}
export interface CreatedScratch extends ScratchPlan {
    rootDev: string;
    rootIno: string;
}
export interface ScratchSettlement {
    prompt: string;
    childSessionId?: string;
    running: boolean;
}
/** What the delegation hooks need from the scratch tracker. */
export interface ScratchHooks {
    prepare(parentSessionId: string, prompt: string): Promise<ScratchPlan | undefined>;
    create(plan: ScratchPlan): CreatedScratch | undefined;
    commit(created: CreatedScratch, parentSessionId: string, hostCallId: string, childSessionId?: string): Promise<boolean>;
    settle(parentSessionId: string, hostCallId: string, settlement: ScratchSettlement): Promise<void>;
}
//# sourceMappingURL=cleanup-types.d.ts.map