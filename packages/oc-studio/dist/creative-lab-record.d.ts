import type { CreativeLabDecision } from "./rpc-creative-lab.js";
/** A decision with the internal identity that never leaves the server. */
export interface DecisionRecord {
    decision: CreativeLabDecision;
    /** SHA-256 of the whole normalized document; past the hash cap the size stands in for the rest. */
    contentHash: string;
    councilId?: string;
}
/**
 * Reads the decision document for one project scope. The slug is only matched
 * against the listed projects, never joined into a path as given.
 */
export declare function readCreativeLabDecision(root: string, projects: ReadonlyArray<{
    id: string;
    path?: string;
}>, projectSlug?: string): CreativeLabDecision | undefined;
/** Summarizes one decision document; `scope` limits the media it may reference. */
export declare function readDecisionFile(rootReal: string, scope: string, path: string, projectId?: string): CreativeLabDecision | undefined;
export declare function readDecisionRecord(rootReal: string, scope: string, path: string, projectId?: string): DecisionRecord | undefined;
//# sourceMappingURL=creative-lab-record.d.ts.map