/** Audit of one exported SVG: live Inkscape geometry when available, scoped to what the export renders. */
import type { CanvasPresetName, ExportFormat, InkscapeBinary } from "./types.js";
import { type ExportSpec, type InkscapeRunOptions } from "./inkscape-runner.js";
import type { ExportAudit } from "./export-audit-receipt.js";
import { type SvgNode } from "./svg-xml.js";
/** The canvas preset with exactly these dimensions, if any. */
export declare function inferPreset(width: number, height: number): CanvasPresetName | undefined;
export interface AuditExportOptions {
    binary: InkscapeBinary | null;
    root: SvgNode;
    svgXml: string;
    svgPath: string;
    format: ExportFormat;
    spec: ExportSpec;
    run: InkscapeRunOptions;
}
/** Best effort: an audit failure must not cost the user the export. */
export declare function auditExport(options: AuditExportOptions): Promise<ExportAudit | undefined>;
//# sourceMappingURL=export-audit.d.ts.map