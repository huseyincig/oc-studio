export interface QaExpect {
    width?: number;
    height?: number;
    minDurationSec?: number;
    maxDurationSec?: number;
    audio?: boolean;
    fps?: number;
    codec?: string;
    pixFmt?: string;
    /** Require (or forbid) at least one decoded pixel that is not fully opaque. */
    alpha?: boolean;
    /** Minimum stored resolution of PNG and JPEG stills. */
    dpi?: number;
    /** Text the embedded colour profile name of a PNG or JPEG must contain. */
    colorProfile?: string;
}
export interface QaCheckInput {
    files: string[];
    reportPath?: string;
    expect?: QaExpect;
}
export interface QaFinding {
    source: "oc_qa_check" | "oc-inkscape-audit";
    severity: "blocker" | "warning";
    code: string;
    message: string;
    asset: string;
    location?: string;
    /** Every detected range; stored in the report only, never returned by the tool. */
    spans?: QaSpan[];
    /** Ranges dropped to keep the report within its size cap. */
    spansOmitted?: number;
}
export interface QaSpan {
    startSec: number;
    endSec?: number;
    durationSec?: number;
}
export type QaMediaKind = "video" | "audio" | "image" | "other";
export interface QaFileResult {
    path: string;
    kind: QaMediaKind;
    missing?: boolean;
    /** Technical outcome for this file; "pass" means media analysis really ran. */
    status?: QaReportStatus;
    /** Absent when no stable proof of the checked bytes could be taken. */
    sha256?: string;
    sizeBytes?: number;
    width?: number;
    height?: number;
    durationSec?: number;
    fps?: number;
    /** Human-readable codec of the picture stream, else of the first audio stream. */
    codec?: string;
    hasVideo?: boolean;
    hasAudio?: boolean;
    pixFmt?: string;
    /** Set only when `expect.alpha` was checked. */
    hasAlpha?: boolean;
}
export type QaReportStatus = "pass" | "fail" | "incomplete";
export interface QaResult {
    status: QaReportStatus;
    files: QaFileResult[];
    findings: QaFinding[];
}
export type QaMediaMetadata = Pick<QaFileResult, "width" | "height" | "durationSec" | "fps" | "codec">;
export interface QaFileHash extends QaMediaMetadata {
    path: string;
    sha256: string;
    sizeBytes: number;
    checkedAt: string;
}
/** Which review modalities the reviewer says were exercised. */
export interface QaChecks {
    visual?: "run" | "not_run" | "not_applicable";
    listening?: "run" | "not_run" | "not_applicable";
    /** Whether the deliverable was compared with the supplied reference images. */
    referenceCompare?: "run" | "not_run" | "not_applicable";
}
export interface QaJudgement {
    /** Reviewer verdict written in the report; never derived from `hashStatus`. */
    verdict?: QaReportStatus;
    /** Why a reviewer wrote a verdict that is not shown. */
    verdictIssue?: "conflict" | "unrecognized";
}
/** A brief, concept or storyboard the review was made against. */
export interface QaBaselineEntry {
    path: string;
    sha256: string;
}
export interface AssetQaStatus extends QaJudgement {
    hashStatus: "verified" | "stale" | "unverified" | "unavailable";
    stale: boolean;
    /** The brief, concept or storyboard changed; `stale` alone can also mean a media file did. */
    outdated?: true;
    checks?: QaChecks;
    reportPath?: string;
    files: Array<QaMediaMetadata & QaJudgement & {
        path: string;
        hashStatus: "match" | "changed" | "missing" | "unchecked";
        checks?: QaChecks;
    }>;
}
//# sourceMappingURL=qa-types.d.ts.map