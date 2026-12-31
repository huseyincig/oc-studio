/** Layout collision checks: leaders over text, labels spilling out of their pills and callout leaders crossing each other. */
import type { AuditSeverity, BoxRect, JsonObject } from "./types.js";
import { type SvgNode } from "./svg-xml.js";
import { type BoxRecord, type LeaderGeometry } from "./svg-audit-records.js";
export interface WorkBudget {
    /** Consume `units` of work; false once the budget is exhausted. */
    spend: (units?: number) => boolean;
    /** Record that the check had to approximate or skip something. */
    incomplete: () => void;
}
export interface LayoutAuditContext {
    root: SvgNode;
    records: BoxRecord[];
    addIssue: (code: string, severity: AuditSeverity, message: string, elementId?: string, details?: JsonObject) => void;
    /** Blocking findings that rest on estimated text geometry are reported as warnings. */
    downgradeEstimated: boolean;
}
type Leader = LeaderGeometry & {
    record: BoxRecord;
};
export declare function intersection(a: BoxRect, b: BoxRect): BoxRect | null;
export declare function coversMost(shape: BoxRect, textBox: BoxRect): boolean;
export declare function auditTextLeaders(context: LayoutAuditContext, texts: BoxRecord[], leaders: Leader[], budget: WorkBudget): void;
export declare function auditTextContainers(context: LayoutAuditContext, texts: BoxRecord[], budget: WorkBudget): void;
export declare function auditLeaderCrossings(context: LayoutAuditContext, leaders: Leader[], texts: BoxRecord[], pairs: WorkBudget, segments: WorkBudget): void;
export declare const CROSSING_SEGMENT_BUDGET = 200000;
export declare function collectLeaders(records: BoxRecord[]): Leader[];
export {};
//# sourceMappingURL=svg-audit-layout.d.ts.map