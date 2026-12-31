/** Layer 0: constants, public contracts and internal state shapes of the Worker Watchdog. */
import type { WatchdogConfig } from "../config.js";
import type { FailureClass } from "../failure-classifier.js";
import type { WorkerUpdatedEvent } from "../rpc-tool-surfaces.js";
import type { ActivityEntryInput, WorkerDetail, WorkerDetailInput } from "../worker-activity.js";
import type { RepetitionLoopResult, ToolCallEntry, ToolCallHistory } from "../worker-watchdog-detectors.js";
import type { EmissionGuard } from "./emission-guard.js";
import type { ProgressBoard } from "./progress-report.js";
import type { RecoveryLedger } from "./recovery.js";
import type { UsageTelemetry } from "./usage-telemetry.js";
/** Instruction-entry key carrying watchdog recovery guidance to a parent. */
export declare const WATCHDOG_RECOVERY_INSTRUCTION_KEY = "oc-studio-worker-recovery";
/** Minimum interval between non-transition worker detail telemetry pushes. */
export declare const WORKER_DETAIL_EMIT_INTERVAL_MS = 2000;
/** Timeout for one best-effort session metadata lookup. */
export declare const WATCHDOG_LOOKUP_TIMEOUT_MS = 2000;
/** Minimum delay between retries after a transient session lookup failure. */
export declare const WATCHDOG_LOOKUP_RETRY_MS = 5000;
export declare const TAIL_MAX_CHARS = 8192;
export declare const CLEAN_TAIL_MAX_CHARS = 2048;
export declare const SILENT_HEAL_MIN_CHARS = 24;
export declare const LOOP_CLEAR_MIN_CHARS = 200;
export declare const MAX_SESSION_META = 1000;
export declare const MAX_PENDING_TOOLS = 64;
export declare const MAX_TOOL_NAMES = 64;
export declare const MAX_PARENT_HOPS = 8;
export declare const MAX_LOOKUP_QUEUE = 32;
export declare const MAX_INTERRUPTED_TOMBSTONES = 200;
export declare const LOOP_SCAN_MIN_CHARS = 256;
export declare const LOOP_SCAN_INTERVAL_MS = 2000;
export declare const RETRY_GRACE_MAX_MS: number;
export declare const MAX_PRODUCED_FILES = 16;
export declare const MAX_CHILD_CALL_BINDINGS = 1000;
export declare const MAX_ROOT_SKILL_SESSIONS = 128;
export declare const TERMINAL_EXECUTION_EVENTS: ReadonlySet<string>;
export type WatchdogPhase = "starting" | "thinking" | "streaming" | "tool" | "shell" | "compacting" | "idle";
export type WatchdogHealth = "healthy" | "stalled_warning" | "loop_detected" | "interrupted_stall" | "interrupted_loop";
export type WatchdogOutcome = "completed" | "failed" | "interrupted";
export type WatchdogStatus = "running" | "stalled" | WatchdogOutcome;
export interface LoopScan {
    pending: string;
    chars: number;
    at: number;
}
export interface WorkerWatchdogInstructionsEntryLike {
    put?(input: {
        sessionID: string;
        key: string;
        value: unknown;
    }): Promise<unknown> | unknown;
    remove?(input: {
        sessionID: string;
        key: string;
    }): Promise<unknown> | unknown;
}
export interface WorkerWatchdogSessionLike {
    get?(input: {
        sessionID: string;
    }): Promise<unknown> | unknown;
    prompt?(input: {
        sessionID: string;
        delivery?: "steer" | "queue";
        text: string;
    }): Promise<unknown> | unknown;
    interrupt?(input: {
        sessionID: string;
    }): Promise<unknown> | unknown;
    instructions?: {
        entry?: WorkerWatchdogInstructionsEntryLike;
    };
}
export interface WorkerWatchdogContextLike {
    session?: WorkerWatchdogSessionLike;
}
/** Minimal effort-state surface needed for telemetry updates. */
export interface WorkerWatchdogEffortStateLike {
    getActiveWorkers?(sessionID: string): string[];
    getExplicitWorkers?(sessionID: string): string[];
    getWorkerDetails?(sessionID: string): WorkerDetail[];
    upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
    removeWorkerDetail?(sessionID: string, workerId: string, patch?: {
        status?: string;
        health?: string;
        stallReason?: string;
        failureClass?: string;
    }): unknown;
    recordActivity?(sessionID: string, entry: ActivityEntryInput): unknown;
}
/** Extended worker update payload emitted by the watchdog. */
export interface WorkerWatchdogUpdateEvent extends WorkerUpdatedEvent {
    phase?: string;
    health?: string;
    stallReason?: string;
    reasoningChars?: number;
    outputChars?: number;
    toolCount?: number;
    lastTool?: string;
    lastEventAt?: string;
}
/** Structured guidance injected into the root session on Stage 2 interrupt. */
export interface WorkerRecoveryInstruction extends Record<string, unknown> {
    kind: "worker-recovery";
    agent: string;
    childAgent: string;
    childSessionID: string;
    reason: string;
    phase: string;
    health: string;
    elapsedSec: number;
    lastEventAgeSec: number;
    reasoningChars: number;
    outputChars: number;
    toolCount: number;
    lastTool: string;
    instruction: string;
    failureClass?: FailureClass;
    producedFiles?: string[];
}
export interface WorkerCompletionInfo {
    rootSessionID: string;
    childSessionID: string;
    agent: string;
    workerKey?: string;
    finalText: string;
    producedFiles: string[];
}
export interface WorkerInterruptionInfo {
    rootSessionID: string;
    childSessionID: string;
    agent: string;
    workerKey?: string;
    reason: string;
    producedFiles: string[];
}
export interface ChildCallBinding {
    parentSessionID: string;
    callID: string;
}
export interface WorkerWatchdogOptions {
    ctx: WorkerWatchdogContextLike;
    config?: Partial<WatchdogConfig>;
    /** Live config source; takes precedence over `config` and is re-read on events and ticks. */
    getConfig?: () => Partial<WatchdogConfig> | undefined;
    effortState?: WorkerWatchdogEffortStateLike;
    /** True when the role has a model fallback a fresh delegation can take. */
    getRoleHasFallback?: (roleId: string) => boolean;
    /** A child run failed on a model that may need a cooldown; `ran` is the model it used. */
    onPrimaryFailure?: (info: {
        agent: string;
        ran: string | undefined;
        failureClass: FailureClass;
    }) => void;
    now?: () => number;
    signal?: AbortSignal;
    onWorkerChange?: (event: WorkerWatchdogUpdateEvent) => unknown;
    emitState?: (sessionID: string) => Promise<void> | void;
    /** The host named the exact child that one parent tool call created or resumed. */
    onChildBoundByCall?: (parentSessionID: string, callID: string, childSessionID: string) => unknown;
    /** A supervised child finished successfully. */
    onWorkerCompleted?: (info: WorkerCompletionInfo) => unknown;
    /** A supervised child ended interrupted, by the watchdog or anyone else. */
    onWorkerInterrupted?: (info: WorkerInterruptionInfo) => unknown;
    /** Keep pending recovery notes in the host when the watchdog is disposed. */
    preserveRecoveryEntries?: boolean;
}
export interface SessionMeta {
    child: boolean;
    parentID?: string;
    agent?: string;
    ended?: boolean;
    deleted?: boolean;
    /** Kept here because the worker state is dropped between turns. */
    loadedSkills?: string[];
}
export interface SessionLookupResult {
    definitive: boolean;
    parentID?: string;
    agent?: string;
}
export interface NudgeProgressSnap {
    reasoningChars: number;
    outputChars: number;
    toolInputChars: number;
    toolCount: number;
    lastProgressAt: number;
}
export type NudgeReason = "silent" | "repetition" | "tool_loop";
export interface PendingInterrupt {
    kind: "stall" | "loop";
    detail: string;
}
export interface PendingTool {
    entry?: ToolCallEntry;
    tool?: string;
    inputHash: string;
    activeId: string;
    distinctFromPrevious: boolean;
    /** Skill this call asked for; counted as loaded only once it succeeds. */
    skill?: string;
    /** Assistant message of the step that made the call. */
    step?: string;
    /** Digest of the latest progress metadata; a repeat of it is not progress. */
    progressHash?: string;
    /** The latest progress repeated the one before it. */
    frozen?: boolean;
    /** Set by `tool.called`; an early `tool.progress` only leaves a placeholder. */
    called?: boolean;
    /** Output paths named by the call input; counted only if the call succeeds. */
    files?: string[];
}
export interface WatchdogState {
    childID: string;
    parentID: string;
    rootSessionID: string;
    /** Active work from before a reconnect that no event has vouched for yet. */
    unconfirmed?: {
        since: number;
        tools: Set<string>;
        shells: Set<string>;
        compacting: boolean;
    };
    /** Set while a failed lookup left the root provisional. */
    rootRetry?: {
        ancestor: string;
        failedAt: number;
    };
    agent: string;
    /** Bare `provider/model` from `session.created`; tells parallel council seats apart. */
    model?: string;
    /** Model and variant of the latest step, shown instead of the launch choice. */
    served?: {
        model: string;
        variant?: string;
    };
    workerKey?: string;
    fallbackWorkerKey?: string;
    fallbackDetailRootSessionID?: string;
    phase: WatchdogPhase;
    status: WatchdogStatus;
    health: WatchdogHealth;
    stallReason?: string;
    startedAt: number;
    lastEventAt: number;
    lastProgressAt: number;
    lastProgressReportAt: number;
    /** Skills the host activated in this child, across its turns. */
    loadedSkills: string[];
    executionStarted: boolean;
    reasoningChars: number;
    outputChars: number;
    toolInputChars: number;
    reasoningScan: LoopScan;
    textScan: LoopScan;
    toolCount: number;
    lastTool?: string;
    activeToolIds: Set<string>;
    activeShellIds: Set<string>;
    compacting: boolean;
    reasoningTail: string;
    textTail: string;
    /** Head of the latest public text segment; never holds reasoning events. */
    finalText: string;
    resultExcerpt?: string;
    toolHistory: ToolCallHistory;
    pendingTools: Map<string, PendingTool>;
    toolNames: Map<string, string>;
    nudgeSentAt?: number;
    nudgeProgressAt?: number;
    nudgeReason?: NudgeReason;
    nudgeProgressSnap?: NudgeProgressSnap;
    nudgeCleanChars: number;
    nudgeCleanTail: string;
    loopTool?: string;
    silentNudgeCount: number;
    turnGeneration: number;
    /** Recovery-ledger stamp taken when this child turn began. */
    birth: number;
    /** Signature of the alternating tool cycle already steered this turn. */
    steeredAlternatingKey?: string;
    pendingInterrupt?: PendingInterrupt;
    interrupted: boolean;
    interruptInFlight: boolean;
    interruptAttempts: number;
    /** Set once the current warning's inability to interrupt has been surfaced. */
    interruptReported: boolean;
    postNudgeLoopHits: number;
    lastReasoningLoop?: RepetitionLoopResult;
    lastTextLoop?: RepetitionLoopResult;
    lastDetailEmitAt: number;
    lastEmittedPhase?: string;
    lastEmittedHealth?: string;
    lastEmittedStatus?: string;
    lastEmittedRetryUntil?: number | undefined;
    active: boolean;
    failureClass?: FailureClass;
    /** `session.created` title: the launching call's description. */
    title?: string;
    /** A scheduled provider retry; silence before it is not a stall. */
    retryUntil?: number;
    producedFiles: string[];
    inputStreak?: {
        hash: string;
        count: number;
    };
    deadStreamSteered: boolean;
    guard: EmissionGuard;
}
/** Shared context the watchdog facade hands to its stateless modules. */
export interface WatchdogRuntime {
    readonly config: WatchdogConfig;
    readonly disposed: boolean;
    readonly ctx: WorkerWatchdogContextLike;
    readonly effortState: WorkerWatchdogEffortStateLike | undefined;
    readonly now: () => number;
    readonly onWorkerChange: WorkerWatchdogOptions["onWorkerChange"];
    readonly emitState: WorkerWatchdogOptions["emitState"];
    readonly getRoleHasFallback: WorkerWatchdogOptions["getRoleHasFallback"];
    readonly onPrimaryFailure: WorkerWatchdogOptions["onPrimaryFailure"];
    readonly workers: Map<string, WatchdogState>;
    readonly sessionMeta: Map<string, SessionMeta>;
    /** Skills each root session loaded; child skills stay on their own state. */
    readonly rootSkills: Map<string, string[]>;
    /** Root `skill` calls awaiting their outcome, by session and then call id. */
    readonly rootPendingSkillCalls: Map<string, Map<string, string>>;
    readonly recovery: RecoveryLedger;
    readonly progress: ProgressBoard;
    readonly usage: UsageTelemetry;
    /** Exact child session to parent tool call, as reported by the host. */
    readonly childCallBindings: Map<string, ChildCallBinding>;
    readonly onChildBoundByCall: WorkerWatchdogOptions["onChildBoundByCall"];
    readonly onWorkerCompleted: WorkerWatchdogOptions["onWorkerCompleted"];
    readonly onWorkerInterrupted: WorkerWatchdogOptions["onWorkerInterrupted"];
    /** Children the watchdog interrupted and that have not completed a turn since. */
    readonly interruptedChildren: Set<string>;
    /** Sessions queued at the resource gate; their silence is not a stall. */
    readonly resourceWaiting: Set<string>;
    readonly lookupInFlight: Set<string>;
    readonly lookupFailedAt: Map<string, number>;
    readonly pendingLookupEvents: Map<string, unknown[]>;
    readonly rootResolutionInFlight: Set<string>;
    /** Re-enters event ingestion; used to replay events queued behind a session lookup. */
    readonly ingest: (event: unknown) => void;
}
//# sourceMappingURL=types.d.ts.map