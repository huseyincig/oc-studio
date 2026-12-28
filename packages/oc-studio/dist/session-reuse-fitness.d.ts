/** What the watchdog and tracker currently know about a child session. */
export interface ChildReuseState {
    interrupted: boolean;
    deleted: boolean;
    active: boolean;
    /** Skills the child has activated; absent when that history is unknown. */
    loadedSkills?: readonly string[];
}
export type ReuseBlock = "child-deleted" | "child-interrupted" | "agent-mismatch" | "root-mismatch";
export interface ReuseFacts extends Partial<ChildReuseState> {
    childID: string;
    requestedAgent: string;
    childAgent?: string;
    /** Role the local worker tracker holds for this child. */
    trackedAgent?: string;
    childRootID?: string;
    callerRootID?: string;
}
export type SteerBlock = "creative-lab-seat" | "unverified-identity";
export type ReuseDecision = {
    action: "reuse";
} | {
    action: "steer";
    childID: string;
    note: string;
} | {
    action: "block";
    reason: SteerBlock;
    message: string;
} | {
    action: "fresh";
    reason: ReuseBlock;
    note: string;
    promptNote: string;
};
/** Unknown facts never block reuse of an idle child. */
export declare function assessSessionReuse(facts: ReuseFacts): ReuseDecision;
//# sourceMappingURL=session-reuse-fitness.d.ts.map