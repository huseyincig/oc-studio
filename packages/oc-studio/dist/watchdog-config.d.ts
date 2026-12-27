/** Smart liveness and loop-supervision settings for delegated workers. */
export interface WatchdogConfig {
    enabled: boolean;
    checkIntervalMs: number;
    silentWarnMs: number;
    graceAfterNudgeMs: number;
    activeToolMultiplier: number;
    maxIdenticalToolCalls: number;
    maxRepeatedClauses: number;
    /** Failed `session.interrupt` calls tolerated per worker turn. */
    maxInterruptAttempts: number;
    /** Cap on A-B repeats before an alternating cycle counts; `maxIdenticalToolCalls` applies below it. */
    maxAlternationRepeats: number;
    /** Watchdog steers allowed per worker turn. */
    maxSteersPerTurn: number;
    /** Consecutive same-input tool calls before a soft reminder. */
    maxIdenticalToolInputCalls: number;
    /** Reasoning without any output before a soft reminder; high so deep reasoning is left alone. */
    deadStreamMinReasoningChars: number;
    /** How often the root session gets a running-worker note; 0 disables it. */
    progressReportIntervalMs: number;
}
/** Validated Worker Watchdog defaults. */
export declare const DEFAULT_WATCHDOG_CONFIG: Readonly<WatchdogConfig>;
/** Merges one raw watchdog layer onto `base`, warning about invalid values. */
export declare function normalizeWatchdogConfig(raw: unknown, base: WatchdogConfig, warnings?: string[], label?: string): WatchdogConfig;
/** Resolves a partial Worker Watchdog config against validated defaults. */
export declare function resolveWatchdogConfig(value?: Partial<WatchdogConfig> | null): WatchdogConfig;
//# sourceMappingURL=watchdog-config.d.ts.map