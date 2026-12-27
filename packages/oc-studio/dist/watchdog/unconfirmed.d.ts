import type { WatchdogRuntime, WatchdogState } from "./types.js";
/** The work keeps counting as active; only later evidence or a long quiet spell drops it. */
export declare function markUnconfirmed(state: WatchdogState, now: number): void;
/** Applied to every in-turn event before it is handled. */
export declare function settleUnconfirmed(state: WatchdogState, type: string, data: Record<string, unknown>): void;
export declare function expireUnconfirmed(rt: WatchdogRuntime, state: WatchdogState, now: number): void;
//# sourceMappingURL=unconfirmed.d.ts.map