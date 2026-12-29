import type { BrandSummary } from "./rpc.js";
/** Reads a whole UTF-8 file, or nothing when it exceeds `maxBytes`. */
export declare function readCappedText(filePath: string, maxBytes: number): string | undefined;
/**
 * Brand kit presence and summary for the Studio state view. A channel project
 * reads its channel's brand, then the root's, and never another channel's.
 */
export declare function brandSummaryFor(workspaceDir: string, options?: {
    projectSlug?: string;
}): BrandSummary;
//# sourceMappingURL=brand-summary.d.ts.map