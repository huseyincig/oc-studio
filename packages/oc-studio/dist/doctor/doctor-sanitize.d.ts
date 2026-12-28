/** Flattens free text so configured or probed values cannot forge report lines or markers. */
import type { DoctorApplyResult, DoctorReport } from "./doctor-types.js";
export declare function sanitizeReport(report: DoctorReport): DoctorReport;
/** Covers the fields an apply result prints; `before` and `after` are not printed as text. */
export declare function sanitizeApplyResult(result: DoctorApplyResult): DoctorApplyResult;
//# sourceMappingURL=doctor-sanitize.d.ts.map