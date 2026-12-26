/**
 * Admission control for heavy shell jobs and the single Krita bridge. Every
 * failure path lets the call run: the gate delays work but never refuses it.
 */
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
    onReconnect(): void;
    snapshot(): ResourceGateSnapshot;
    dispose(): void;
}
export declare function createResourceGate(options: ResourceGateOptions): ResourceGate;
//# sourceMappingURL=resource-gate.d.ts.map