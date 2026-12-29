/** Connects the research access guard to session lineage and the host hooks. */
import type { AfterExecuteEventLike, BeforeExecuteEventLike, ContextHookEventLike } from "./delegation-types.js";
import type { ResearchAccessGuardOptions } from "./research-access-guard.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";
export declare function createResearchAccessWiring(options: {
    ctx: SessionWorkspaceContextLike;
    effortState: object;
} & Pick<ResearchAccessGuardOptions, "isWebSearchUnconfigured" | "isGuiAttached">): {
    shapeContext(event: ContextHookEventLike): Promise<void>;
    /** Only a prompt on a confirmed root session lifts the block. */
    onPrompt(sessionID: string): Promise<void>;
    checkBefore(event: BeforeExecuteEventLike): Promise<void>;
    recordAfter(event: AfterExecuteEventLike): Promise<void>;
};
//# sourceMappingURL=research-access-wiring.d.ts.map