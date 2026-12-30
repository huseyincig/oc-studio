import type { OcStudioConfig } from "./config.js";
import type { ContextHookEventLike } from "./delegation.js";
/** Composes onto the context hook; the line is static per directory, so prompt caches stay valid. */
export declare function withSharedLibraryHint(base: (event: ContextHookEventLike) => void | Promise<void>, getConfig: () => OcStudioConfig): (event: ContextHookEventLike) => void | Promise<void>;
//# sourceMappingURL=shared-library-hint.d.ts.map