/** Layer 0: decides whether one more watchdog steer is worth sending to a worker. */
export type SteerKind = "silent" | "repetition" | "tool_loop" | "interrupt";
export declare const STEER_IMMUNE_MS = 10000;
export interface SteerRequest {
    kind: SteerKind;
    /** Discriminating text of the alert, without message boilerplate. */
    key: string;
    /** Alerts from different episodes are never duplicates of each other. */
    episode?: number;
    now: number;
    budget: number;
    active: boolean;
    phase: string;
    /** A reminder: budgeted apart, so it never uses up or delays a real nudge. */
    soft?: boolean;
}
export declare class EmissionGuard {
    private sent;
    private count;
    private softCount;
    private lastAt;
    private lastRank;
    /** True when the steer may be sent; an allowed steer is recorded. */
    allow(request: SteerRequest): boolean;
    noteInterrupt(now: number): void;
    /** Restores the budget; only the post-interrupt immune window outlives a turn. */
    resetTurn(): void;
}
//# sourceMappingURL=emission-guard.d.ts.map