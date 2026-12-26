export declare const MAX_USAGE_SESSIONS = 200;
export interface SessionUsage {
    inputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number;
    stepCount: number;
    lastTtftMs?: number;
    avgTtftMs?: number;
    lastTps?: number;
    avgTps?: number;
    lastModel?: string;
    updatedAt: number;
}
export declare function isUsageEvent(type: string): boolean;
export declare class UsageTelemetry {
    private readonly sessions;
    ingest(type: string, sessionID: string, data: Record<string, unknown>, at: number): void;
    get(sessionID: string): SessionUsage | undefined;
    forget(sessionID: string): void;
    clear(): void;
}
//# sourceMappingURL=usage-telemetry.d.ts.map