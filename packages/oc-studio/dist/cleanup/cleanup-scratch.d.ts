import type { SessionProbe } from "../campaign-continuity.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import type { CleanupHost } from "./cleanup-paths.js";
import type { ProvenanceStore } from "./cleanup-provenance.js";
import type { ChildOutcome, CreatedScratch } from "./cleanup-types.js";
export { commitScratchRoot, createScratchFolder, planScratchRoot, registerScratchRoot, } from "./cleanup-scratch-roots.js";
/** The folder assigned by this launch: the line is appended last. */
export declare const assignedScratchId: (prompt: string) => string | undefined;
export declare function createScratchTracker(options: {
    store: ProvenanceStore;
    ctx: SessionWorkspaceContextLike;
    host?: CleanupHost;
    /** Reads whether a child still runs; undefined means the host no longer knows it. */
    probe?: SessionProbe;
}): {
    prepare(parentSessionId: string, prompt: string): Promise<import("./cleanup-types.js").ScratchPlan | undefined>;
    create(plan: import("./cleanup-types.js").ScratchPlan): CreatedScratch | undefined;
    commit(created: CreatedScratch, parentSessionId: string, hostCallId: string, childSessionId?: string): Promise<boolean>;
    settle(parentSessionId: string, hostCallId: string, settlement: import("./cleanup-types.js").ScratchSettlement): Promise<void>;
    sealChild(childSessionId: string): Promise<void>;
    abandon: (callId: string) => Promise<void>;
    sessionProjects: (sessionID: string) => ReadonlyArray<{
        workspaceRoot: string;
        projectId: string;
    }>;
    forgetSession(sessionID: string): void;
    /** Resolves once every state change queued so far is stored. */
    flush: () => Promise<void>;
    /** `abandon` for a refused call, found through the input the delegation hook rewrote. */
    abandonRefused(input: unknown): Promise<void>;
    /** Records the child as soon as it is known, so a restart can still settle it. */
    bindCall(parentSessionId: string, hostCallId: string, childSessionId: string): Promise<void>;
    /** Call only while no delegated worker is live in this process. */
    settleStale(projectRoot: string): Promise<void>;
    /** A deleted session never reports how it ended, so its unfinished folders become report-only. */
    childDeleted(childID: string): Promise<void>;
    childStarted(childID: string): Promise<void>;
    childEnded(childID: string, outcome?: ChildOutcome): Promise<void>;
};
//# sourceMappingURL=cleanup-scratch.d.ts.map