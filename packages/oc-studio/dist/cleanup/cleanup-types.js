/** Contracts, schema and bounds of the Director-only `oc_cleanup` tool. */
export const OC_CLEANUP_TOOL_NAME = "oc_cleanup";
export const CLEANUP_ACTIONS = ["plan", "apply", "restore", "purge"];
export const OC_CLEANUP_INPUT_SCHEMA = {
    type: "object",
    additionalProperties: false,
    required: ["action", "projectId"],
    properties: {
        action: { type: "string", enum: [...CLEANUP_ACTIONS] },
        projectId: { type: "string", minLength: 1, maxLength: 200, description: "<slug>, or <client>:<slug>." },
        planId: { type: "string", minLength: 1, maxLength: 64, description: "From plan; required by apply and purge." },
        quarantineId: { type: "string", minLength: 1, maxLength: 64, description: "From plan or apply; required by restore." },
    },
};
export const WORK_DIR = ".oc-work";
export const QUARANTINE_DIR = ".quarantine";
export const LOCK_NAME = ".cleanup.lock";
/**
 * The record holding quarantined HyperFrames backups. No worker owns it, so it never has a `childOutcome`
 * and project close therefore never moves or purges its files.
 */
export const BACKUP_RECORD_ID = "hyperframes-backups";
export const CLEANUP_LIMITS = {
    maxScanEntries: 20_000,
    maxDepth: 16,
    maxFileBytes: 512 * 1024 * 1024,
    maxHashBytes: 2 * 1024 * 1024 * 1024,
    maxRootsPerProject: 128,
    maxQuarantineEntries: 1_000,
    maxPlans: 32,
    planTtlMs: 15 * 60_000,
    maxListed: 100,
    minAgeMs: 5_000,
    retentionDays: 7,
};
export const EXTERNAL_WRITER_NOTE = "Writers outside this OpenCode process cannot be ruled out.";
export class CleanupRefusal extends Error {
    constructor(message) {
        super(`oc_cleanup refused: ${message}`);
        this.name = "CleanupRefusal";
    }
}
/** A root whose list is full is left to manual cleanup altogether. */
export const MAX_RESTORED_PATHS = 200;
/** Cancelled or failed work is evidence for recovery; no later event or cleanup may discard it. */
export const endedUnsuccessfully = (root) => root.childOutcome === "failed" || root.childOutcome === "interrupted";
//# sourceMappingURL=cleanup-types.js.map