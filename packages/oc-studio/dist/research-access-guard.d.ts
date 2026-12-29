/**
 * In-memory memory of a cancelled or denied `websearch`, per root session, so a
 * headless campaign stops retrying it. It only ever narrows what is callable:
 * permissions and config are never read or written.
 */
export interface ResearchAccessGuardOptions {
    resolveRootSessionId?: (sessionID?: string) => string | undefined;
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
    }): void;
    /** Call on a fresh user prompt: permissions or the attached client may have changed. */
    clearSession(sessionID?: string): void;
    isBlocked(sessionID?: string): boolean;
}
export declare function createResearchAccessGuard(options?: ResearchAccessGuardOptions): ResearchAccessGuard;
//# sourceMappingURL=research-access-guard.d.ts.map