import type { ProvenanceStore } from "./cleanup-provenance.js";
import type { CreatedScratch, ProjectTarget, ScratchPlan } from "./cleanup-types.js";
export declare function planScratchRoot(project: ProjectTarget): ScratchPlan;
export declare const rootPath: (scratch: ScratchPlan) => string;
export declare function createScratchFolder(plan: ScratchPlan): CreatedScratch | undefined;
export declare function commitScratchRoot(store: ProvenanceStore, created: CreatedScratch, childSessionId?: string, parentSessionId?: string): Promise<boolean>;
/** Creates and records one scratch root in an existing project. */
export declare function registerScratchRoot(store: ProvenanceStore, input: {
    workspaceRoot: string;
    projectId: string;
    childSessionId?: string;
}): Promise<CreatedScratch | undefined>;
//# sourceMappingURL=cleanup-scratch-roots.d.ts.map