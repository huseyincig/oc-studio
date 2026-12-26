import type { CreativeLabDecision } from "./rpc-creative-lab.js";
/**
 * Reads the decision document for one project scope. The slug is only matched
 * against the listed projects, never joined into a path as given.
 */
export declare function readCreativeLabDecision(root: string, projects: ReadonlyArray<{
    id: string;
}>, projectSlug?: string): CreativeLabDecision | undefined;
/** Summarizes one decision document; `scope` limits the media it may reference. */
export declare function readDecisionFile(rootReal: string, scope: string, path: string, projectId?: string): CreativeLabDecision | undefined;
//# sourceMappingURL=creative-lab-record.d.ts.map