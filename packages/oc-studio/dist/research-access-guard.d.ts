/**
 * Keeps a headless campaign away from a `websearch` it cannot use: one that was cancelled or denied
 * (remembered per root session), or one with no configured provider and no GUI to answer the setup
 * form. It only ever narrows what is callable: permissions and config are never written.
 */
export interface ResearchAccessGuardOptions {
    resolveRootSessionId?: (sessionID?: string) => string | undefined;
    /** True once the host was observed to have no usable websearch provider. */
    isWebSearchUnconfigured?: () => boolean;
    /** A GUI user can answer the host's provider setup form. */
    isGuiAttached?: () => boolean;
}
export interface ResearchAfterEvent {
    tool?: string;
    sessionID?: string;
    status?: string;
    error?: unknown;
    output?: unknown;
}
export interface ResearchAccessGuard {
    isWebSearchTool(toolName: string): boolean;
    isCancellationOrDenialError(error: unknown): boolean;
    /** True when the root session is newly marked. */
    recordAfter(event: ResearchAfterEvent): boolean;
    checkBefore(event: {
        tool?: string;
        sessionID?: string;
    }): void;
    shapeContext(event: {
        sessionID?: string;
        tools?: Record<string, unknown>;
        system?: Array<{
            type: "text";
            text: string;
        }>;
    }): void;
    /** Call on a fresh user prompt: permissions or the attached client may have changed. */
    clearSession(sessionID?: string): void;
    isBlocked(sessionID?: string): boolean;
}
export declare function createResearchAccessGuard(options?: ResearchAccessGuardOptions): ResearchAccessGuard;
//# sourceMappingURL=research-access-guard.d.ts.map