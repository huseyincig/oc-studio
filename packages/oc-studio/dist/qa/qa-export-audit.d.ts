import type { QaFinding } from "./qa-types.js";
export declare const EXPORT_AUDIT_SOURCE = "oc-inkscape-audit";
export interface ExportAudit {
    findings: QaFinding[];
    /** A receipt exists, but it does not show a complete audit of these bytes. */
    incomplete: boolean;
}
/** The receipt for exactly these bytes; no receipt means nothing to report. */
export declare function readExportAudit(workspaceRoot: string, asset: string, sha256: string): ExportAudit;
//# sourceMappingURL=qa-export-audit.d.ts.map