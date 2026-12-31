import type { AuditReport, ExportFormat } from "./types.js";
export type GeometrySource = "inkscape" | "estimated";
export type AuditScope = "full" | "partial";
export interface ExportAudit {
    report: AuditReport;
    geometrySource: GeometrySource;
    scope: AuditScope;
}
export interface AuditSummary {
    passed: boolean;
    errors: number;
    warnings: number;
    blockingCodes: string[];
    complete: boolean;
    geometrySource: GeometrySource;
    scope: AuditScope;
}
export declare function summarizeAudits(audits: ExportAudit[]): AuditSummary;
export interface ReceiptOptions extends ExportAudit {
    workspaceRoot: string;
    sessionsDir: string;
    filePath: string;
    format: ExportFormat;
}
/** Write the receipt atomically. Never throws: a failure is returned as a warning so the export still stands. */
export declare function writeExportAuditReceipt(options: ReceiptOptions): string | undefined;
//# sourceMappingURL=export-audit-receipt.d.ts.map