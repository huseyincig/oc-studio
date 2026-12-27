export interface QaExpect {
    width?: number;
    height?: number;
    minDurationSec?: number;
    maxDurationSec?: number;
    audio?: boolean;
}
export interface QaCheckInput {
    files: string[];
    reportPath?: string;
    expect?: QaExpect;
}
export interface QaFinding {
    source: "oc_qa_check";
    severity: "blocker" | "warning";
    code: string;
    message: string;
    asset: string;
    location?: string;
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
export interface AssetQaStatus {
    hashStatus: "verified" | "stale" | "unverified" | "unavailable";
    stale: boolean;
    /** Reviewer verdict written in the report; never derived from `hashStatus`. */
    verdict?: QaReportStatus;
    reportPath?: string;
    files: Array<QaMediaMetadata & {
        path: string;
        hashStatus: "match" | "changed" | "missing" | "unchecked";
        verdict?: QaReportStatus;
    }>;
}
//# sourceMappingURL=qa-types.d.ts.map