export interface ReferenceReview {
    /** A current compare sheet is recorded and, given a workspace, verified on disk. */
    proof: boolean;
    /** The reviewer gave a reason that can excuse these references from comparison. */
    reason: boolean;
}
export interface ReferenceReviewOptions {
    /** Sheets are verified on disk only when this is set. */
    workspaceRoot?: string;
    /** Folders report entries may be relative to. */
    bases?: string[];
    /** A sheet must show one of these; empty means no deliverable is known. */
    deliverables?: string[];
}
/**
 * Undefined when the report names no reference files. `own` limits where a reason may come
 * from besides the report itself, so one file cannot borrow another's.
 */
export declare function referenceReviewOf(report: Record<string, unknown>, own?: Array<Record<string, unknown>>, options?: ReferenceReviewOptions): ReferenceReview | undefined;
/** Moves every recorded compare sheet to `previousProofs`: it shows bytes that have since changed. */
export declare function retireCompareProofs(report: Record<string, unknown>): void;
//# sourceMappingURL=qa-compare-proofs.d.ts.map