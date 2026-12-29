/**
 * Shared, in-memory memory of a missing `oc_studio_preview`, so that one catalog miss stops every
 * session from searching for it again. It only adds a system hint; nothing is hidden or blocked.
 */
import type { AfterExecuteEventLike, BeforeExecuteEventLike, ContextHookEventLike } from "./delegation-types.js";
export interface PreviewSurfaceGuardOptions {
    now?: () => number;
    ttlMs?: number;
}
type CallEvent = Pick<BeforeExecuteEventLike, "tool" | "sessionID" | "id" | "callID">;
export declare function createPreviewSurfaceGuard(options?: PreviewSurfaceGuardOptions): {
    markAvailable: () => void;
    recordBefore(event: CallEvent): void;
    recordAfter(event: AfterExecuteEventLike): void;
    shapeContext(event: Partial<Pick<ContextHookEventLike, "tools" | "system">>): void;
};
export {};
//# sourceMappingURL=preview-surface-guard.d.ts.map