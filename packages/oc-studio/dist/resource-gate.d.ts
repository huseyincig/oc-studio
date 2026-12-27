import type { AfterExecuteHook, BeforeExecuteHook } from "./delegation-types.js";
import type { ResourceSlotOptions } from "./resource-gate-slots.js";
import type { ResourceGateSnapshot } from "./rpc-resource-gate.js";
export { MAX_QUEUED_JOBS } from "./resource-gate-slots.js";
export interface ResourceGateOptions extends ResourceSlotOptions {
    signal?: AbortSignal;
}
export interface ResourceGate {
    wrapBefore(baseHook: BeforeExecuteHook): BeforeExecuteHook;
    wrapAfter(baseHook: AfterExecuteHook): AfterExecuteHook;
    handleEvent(event: unknown): void;
    /** Releases the idle session's background leases whose shell is gone; returns how many. */
    reconcileIdle(sessionID: string, background: ReadonlyArray<{
        kind?: string;
        shellID?: string;
    }>): number;
    onReconnect(): void;
    /** For a background child whose end or progress was learned outside the event stream. */
    releaseStaticChild(childSessionID: string): void;
    renewStaticChild(childSessionID: string): void;
    snapshot(): ResourceGateSnapshot;
    dispose(): void;
}
export declare function createResourceGate(options: ResourceGateOptions): ResourceGate;
//# sourceMappingURL=resource-gate.d.ts.map