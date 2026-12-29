import type { SessionProbe } from "../campaign-continuity.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import type { CleanupHost } from "./cleanup-paths.js";
import type { ProvenanceStore } from "./cleanup-provenance.js";
import type { CreatedScratch, ProjectTarget, ScratchPlan } from "./cleanup-types.js";
/** The folder assigned by this launch: the line is appended last. */
export declare const assignedScratchId: (prompt: string) => string | undefined;
export declare function planScratchRoot(project: ProjectTarget): ScratchPlan;
export declare function createScratchFolder(plan: ScratchPlan): CreatedScratch | undefined;
export declare function commitScratchRoot(store: ProvenanceStore, created: CreatedScratch, childSessionId?: string): Promise<boolean>;
/** Creates and records one scratch root in an existing project. */
export declare function registerScratchRoot(store: ProvenanceStore, input: {
    workspaceRoot: string;
    projectId: string;
    childSessionId?: string;
}): Promise<CreatedScratch | undefined>;
export declare function createScratchTracker(options: {
    store: ProvenanceStore;
    ctx: SessionWorkspaceContextLike;
    host?: CleanupHost;
    /** Reads whether a child still runs; undefined means the host no longer knows it. */
    probe?: SessionProbe;
}): {
    prepare(parentSessionId: string, prompt: string): Promise<ScratchPlan | undefined>;
    create(plan: ScratchPlan): CreatedScratch | undefined;
    commit(created: CreatedScratch, parentSessionId: string, hostCallId: string, childSessionId?: string): Promise<boolean>;
    settle(parentSessionId: string, hostCallId: string, settlement: import("./cleanup-types.js").ScratchSettlement): Promise<void>;
    abandon: (callId: string) => Promise<void>;
    /** `abandon` for a refused call, found through the input the delegation hook rewrote. */
    abandonRefused(input: unknown): Promise<void>;
    /** Records the child as soon as it is known, so a restart can still settle it. */
    bindCall(parentSessionId: string, hostCallId: string, childSessionId: string): Promise<void>;
    /** Call only while no delegated worker is live in this process. */
    settleStale(projectRoot: string): Promise<void>;
    childStarted(childID: string): Promise<void>;
    childEnded(childID: string): Promise<void>;
};
//# sourceMappingURL=cleanup-scratch.d.ts.map