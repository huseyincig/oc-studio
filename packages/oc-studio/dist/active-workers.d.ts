/** Derives the active worker ids, so they cannot drift from the live worker details. */
import type { WorkerDetail } from "./worker-activity.js";
/**
 * The added worker keys plus every open detail they do not already stand for.
 * A provisional `…:child` row is the same worker as one added call which has no
 * child bound yet: one of its own role, or any role while it is still unnamed.
 */
export declare function mergeActiveWorkers(added: ReadonlySet<string> | undefined, details: readonly WorkerDetail[]): string[];
//# sourceMappingURL=active-workers.d.ts.map