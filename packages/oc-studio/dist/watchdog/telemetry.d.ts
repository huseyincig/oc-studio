import type { WatchdogRuntime, WatchdogState } from "./types.js";
export declare function recordWatchdogActivity(rt: WatchdogRuntime, state: WatchdogState, label: string, now: number): void;
export declare function retireFallbackDetail(rt: WatchdogRuntime, state: WatchdogState, status?: string): void;
/** Records which child one parent tool call owns, as reported by `tool.progress`. */
export declare function bindChildByCall(rt: WatchdogRuntime, parentSessionID: string, callID: string, childSessionID: string): void;
export declare function emitUpdate(rt: WatchdogRuntime, state: WatchdogState, workerKey: string, roleId: string, transition: boolean): void;
export declare function publishDetail(rt: WatchdogRuntime, state: WatchdogState, transition: boolean): void;
export declare function maybePublishDetail(rt: WatchdogRuntime, state: WatchdogState, now: number, force?: boolean): void;
//# sourceMappingURL=telemetry.d.ts.map