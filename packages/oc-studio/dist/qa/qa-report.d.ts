import type { QaBaselineEntry, QaFileHash, QaMediaMetadata, QaReportStatus, QaResult } from "./qa-types.js";
export declare const QA_REPORT_NAME = "qa-report.json";
export declare const MAX_QA_REPORT_BYTES: number;
/** `projects/<slug>/`, at the top or under client folders; no `.` or `..` segments up to it. */
export declare const PROJECT_ROOT: RegExp;
export declare const isRecord: (value: unknown) => value is Record<string, unknown>;
export declare const checkedOf: (report: Record<string, unknown>) => string[];
export declare const proofsOf: (report: Record<string, unknown>) => QaFileHash[];
/** Valid measurements only: stored reports are editable text. */
export declare function mediaMetadataOf(source: QaMediaMetadata): QaMediaMetadata;
export declare const statusOf: (value: unknown) => QaReportStatus | undefined;
/** Folders a legacy report entry may be relative to: workspace, project or report folder. */
export declare const entryBases: (reportPath: string) => string[];
export declare const baselineOf: (report: Record<string, unknown>) => QaBaselineEntry[];
/** Hash of a small, contained, regular baseline document, or undefined. */
export declare function hashBaselineFile(workspaceRoot: string, path: string): string | undefined;
/** Merges a technical check into a report without ever writing a reviewer verdict. */
export declare function mergeQaReport(existing: unknown, result: QaResult, now: string, 
/** The documents as they are now; omit to leave the stored baseline alone. */
baseline?: QaBaselineEntry[], 
/** Reference images to list; a new one means earlier verdicts never compared it. */
references?: {
    reportPath: string;
    paths: string[];
}): {
    merged: Record<string, unknown>;
    demotedVerdict: boolean;
};
/** Returns the workspace-relative report path for the checked (workspace-relative) files. */
export declare function resolveQaReportPath(workspaceRoot: string, files: string[], reportPath?: string): string;
/** Read, merge and atomically replace a report, one writer per path in this process. */
export declare function writeQaReport(workspaceRoot: string, reportPath: string, result: QaResult, now: string, 
/** Workspace-relative reference images to list in `references[]`. */
references?: string[]): Promise<{
    demotedVerdict: boolean;
    reportStatus: QaReportStatus;
}>;
//# sourceMappingURL=qa-report.d.ts.map