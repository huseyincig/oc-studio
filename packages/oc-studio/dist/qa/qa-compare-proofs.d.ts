export interface ReferenceReview {
    /** A current compare sheet is recorded. */
    proof: boolean;
    /** The reviewer gave the reason a `not_applicable` comparison needs. */
    reason: boolean;
}
/**
 * Undefined when the report names no reference files. `own` limits where a reason may come
 * from besides the report itself, so one file cannot borrow another's.
 */
export declare function referenceReviewOf(report: Record<string, unknown>, own?: Array<Record<string, unknown>>): ReferenceReview | undefined;
/** Moves every recorded compare sheet to `previousProofs`: it shows bytes that have since changed. */
export declare function retireCompareProofs(report: Record<string, unknown>): void;
//# sourceMappingURL=qa-compare-proofs.d.ts.map