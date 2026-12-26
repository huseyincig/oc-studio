/** Layer 2: Stage 1 steer, self-healing and Stage 2 interrupt transitions. */
import type { SteerKind } from "./emission-guard.js";
import type { NudgeReason, PendingInterrupt, WatchdogRuntime, WatchdogState } from "./types.js";
export declare function hasSubstantialOutputProgressSinceNudge(state: WatchdogState): boolean;
/** A reminder only: it raises no warning and therefore never leads to an interrupt. */
export declare function softSteer(rt: WatchdogRuntime, state: WatchdogState, kind: SteerKind, key: string, text: string, now: number): boolean;
export declare function triggerNudge(rt: WatchdogRuntime, state: WatchdogState, kind: NudgeReason, detail: string, now: number, silentElapsedMs?: number, loopTool?: string): void;
export declare function clearWarning(rt: WatchdogRuntime, state: WatchdogState, now: number): void;
/** A finished tool, shell or compaction restarts the quiet window; loop warnings stay. */
export declare function healSilentAfterWork(rt: WatchdogRuntime, state: WatchdogState, now: number): void;
export declare function recordInterrupt(rt: WatchdogRuntime, state: WatchdogState, request: PendingInterrupt, now: number): void;
export declare function triggerInterrupt(rt: WatchdogRuntime, state: WatchdogState, kind: "stall" | "loop", detail: string, now: number): void;
//# sourceMappingURL=escalation.d.ts.map