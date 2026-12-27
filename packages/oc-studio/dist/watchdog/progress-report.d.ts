/**
 * Layer 3: live worker status for the root session, as one replaceable
 * `instructions.entry` per root. Nothing is queued in the inbox or starts a turn.
 */
import type { WatchdogRuntime, WatchdogState, WorkerWatchdogInstructionsEntryLike } from "./types.js";
export declare const WATCHDOG_PROGRESS_INSTRUCTION_KEY = "oc-studio-worker-progress";
export declare class ProgressBoard {
    private readonly entry;
    private readonly roots;
    constructor(entry: () => WorkerWatchdogInstructionsEntryLike | undefined);
    report(rootSessionID: string, childID: string, status: string): void;
    drop(childID: string, keepRoot?: string): void;
    clear(): void;
    /** Writes run one at a time per root and always send the latest list. */
    private schedule;
    private write;
}
export declare function reportProgress(rt: WatchdogRuntime, state: WatchdogState, now: number): void;
//# sourceMappingURL=progress-report.d.ts.map