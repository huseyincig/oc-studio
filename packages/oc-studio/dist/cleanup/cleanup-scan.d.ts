import type { Evidence } from "./cleanup-evidence.js";
import type { CleanupCandidate, ProjectRecord, ProjectTarget } from "./cleanup-types.js";
export interface Scan {
    candidates: CleanupCandidate[];
    /** Reasons that make the whole project read-only. */
    blockers: string[];
    evidence: Evidence;
}
export declare function scanProject(project: ProjectTarget, record: ProjectRecord | undefined, options: {
    minAgeMs: number;
    now: number;
}): Promise<Scan>;
/** A blocked project offers nothing to move. */
export declare function demote(candidates: CleanupCandidate[], reason: string): CleanupCandidate[];
//# sourceMappingURL=cleanup-scan.d.ts.map