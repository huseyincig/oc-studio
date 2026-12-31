import type { WatchdogConfig } from "./config.js";
import type { ChildReuseState } from "./session-reuse-fitness.js";
import type { RecoveryStamps } from "./watchdog/recovery.js";
import type { WorkerWatchdogOptions } from "./watchdog/types.js";
import type { SessionUsage } from "./watchdog/usage-telemetry.js";
export type { RecoveryStamps } from "./watchdog/recovery.js";
export type { SessionUsage } from "./watchdog/usage-telemetry.js";
export { WATCHDOG_LOOKUP_RETRY_MS, WATCHDOG_LOOKUP_TIMEOUT_MS, WATCHDOG_RECOVERY_INSTRUCTION_KEY, WORKER_DETAIL_EMIT_INTERVAL_MS, } from "./watchdog/types.js";
export type { WorkerCompletionInfo, WorkerInterruptionInfo, WatchdogHealth, WatchdogPhase, WorkerRecoveryInstruction, WorkerWatchdogContextLike, WorkerWatchdogEffortStateLike, WorkerWatchdogInstructionsEntryLike, WorkerWatchdogOptions, WorkerWatchdogSessionLike, WorkerWatchdogUpdateEvent, } from "./watchdog/types.js";
/**
 * AOM-grade smart liveness and loop supervisor for delegated child sessions.
 * It only observes child sessions (never roots or `ses_aut_*` automations),
 * uses streamed progress and loop signals instead of a wall-clock kill cap,
 * and escalates from a single soft steer to a single per-turn verified interrupt.
 */
export declare class WorkerWatchdog {
    private currentConfig;
    private configSource;
    private readonly getConfig;
    private suspended;
    private readonly now;
    private readonly workers;
    private readonly sessionMeta;
    private readonly rootSkills;
    private readonly rootPendingSkillCalls;
    /** Children watched since creation, whose empty skill list is therefore complete. */
    private readonly seenFromBirth;
    private readonly recovery;
    private readonly progress;
    private readonly interruptedChildren;
    private readonly usage;
    private readonly childCallBindings;
    private readonly preserveRecoveryEntries;
    private readonly resourceWaiting;
    private readonly lookupInFlight;
    private readonly lookupFailedAt;
    private readonly pendingLookupEvents;
    private readonly rootResolutionInFlight;
    private readonly runtime;
    private timer;
    private readonly signal;
    private readonly abortHandler;
    private disposed;
    constructor(options: WorkerWatchdogOptions);
    private createRuntime;
    get config(): WatchdogConfig;
    private startTimer;
    private refreshConfig;
    /** Pauses stall ticks while the event stream is disconnected. */
    suspend(): void;
    /** Resumes stall ticks and restarts every progress window after a reconnect. */
    resume(now?: number): void;
    /** Exempts a session from stall handling while it is queued at the resource gate. */
    setResourceWait(sessionID: string, waiting: boolean): void;
    private restartQuietWindow;
    /** Stops the periodic timer and releases all in-memory state. Idempotent. */
    dispose(options?: {
        preserveEntries?: boolean;
    }): void;
    /**
     * Synchronous-fast-path event ingestion. Never awaits host RPCs; missing
     * session lookups run asynchronously and are deduplicated per session.
     */
    handleEvent(event: unknown): Promise<void>;
    private ingestNotingBirth;
    /** Token, cost and latency figures of any session, root or child. */
    getSessionUsage(sessionID: string): SessionUsage | undefined;
    getWorkerUsage(childSessionID: string): SessionUsage | undefined;
    /** Skills a root session loaded since the watchdog started. */
    getSessionLoadedSkills(sessionID: string): string[];
    /** Call before `dispose`, which forgets the stamps. */
    snapshotRecovery(): RecoveryStamps;
    hydrateRecovery(stamps: unknown): void;
    /** True while a supervised child session is still executing. */
    isChildActive(sessionID: string): boolean;
    /** What supervision knows about whether a child session is safe to resume. */
    getChildReuseState(sessionID: string): ChildReuseState;
    /**
     * Runs one periodic liveness check with an optional explicit clock value.
     * Never blocks on host RPCs; all side effects are invoked best-effort.
     */
    check(now?: number): void;
    /** Alias for {@link check}. */
    tick(now?: number): void;
}
/** Factory helper for the Worker Watchdog. */
export declare function createWorkerWatchdog(options: WorkerWatchdogOptions): WorkerWatchdog;
//# sourceMappingURL=worker-watchdog.d.ts.map