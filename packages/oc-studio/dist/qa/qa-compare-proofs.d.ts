export interface ReferenceReview {
    /** A current compare sheet is recorded. */
    proof: boolean;
    /** The reviewer left a note, which a `not_applicable` comparison needs. */
    note: boolean;
}
/** Undefined when the report names no reference files. */
export declare function referenceReviewOf(report: Record<string, unknown>): ReferenceReview | undefined;
/** Moves every recorded compare sheet to `previousProofs`: it shows bytes that have since changed. */
export declare function retireCompareProofs(report: Record<string, unknown>): void;
//# sourceMappingURL=qa-compare-proofs.d.ts.map