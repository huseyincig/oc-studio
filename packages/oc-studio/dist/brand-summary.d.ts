import type { BrandSummary } from "./rpc.js";
/** Reads a whole UTF-8 file, or nothing when it exceeds `maxBytes`. */
export declare function readCappedText(filePath: string, maxBytes: number): string | undefined;
/**
 * Brand kit presence and summary for the Studio state view.
 *
 * A channel project reads its channel's brand, then the root's. Any other
 * specific project reads only the root's.
 *
 * Workspace-wide (empty, "all" or "__brand__"), the root's brand wins if it has
 * one. Otherwise the sole channel with a brand kit is used or, when no channel
 * has a kit, the sole channel with any brand file. The result stays neutral when
 * neither is unique, or when the channel scan was capped.
 */
export declare function brandSummaryFor(workspaceDir: string, options?: {
    projectSlug?: string;
}): BrandSummary;
//# sourceMappingURL=brand-summary.d.ts.map