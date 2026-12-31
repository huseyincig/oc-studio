import type { ReferenceReview } from "./qa-compare-proofs.js";
import type { QaChecks, QaJudgement, QaReportStatus } from "./qa-types.js";
export declare const normalizeVerdict: (value: unknown) => QaReportStatus | undefined;
export declare function checksOf(value: unknown): QaChecks | undefined;
export declare const isVisualMedia: (path: string) => boolean;
/** `status`, `verdict` and boolean `pass` of one report or `files[]` entry; unknown words are `null`. */
export declare function signalsOf(record: Record<string, unknown>): Array<QaReportStatus | null>;
export declare function judge(signals: Array<QaReportStatus | null>, context: {
    technical: QaReportStatus | undefined;
    checks: QaChecks | undefined;
    visual: boolean;
    references?: ReferenceReview | undefined;
}): QaJudgement;
//# sourceMappingURL=qa-verdict.d.ts.map