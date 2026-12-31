/** Non-destructive visual proof variants of a document: silhouette, wireframe, logo sheet and reference comparison. */
import type { BoxRect } from "./types.js";
import type { EmbeddedImage } from "./image-source.js";
import { type SvgNode } from "./svg-xml.js";
export type ProofMode = "normal" | "silhouette" | "wireframe" | "logo_sheet";
export declare const PROOF_MODES: ProofMode[];
export interface ProofReport {
    truncated?: boolean;
}
export declare function buildProof(input: SvgNode, mode: ProofMode, report?: ProofReport): SvgNode;
export type ReferenceMode = "side_by_side" | "overlay";
export interface ReferenceOptions {
    /** Overlay target in root user units (defaults to the whole viewBox). */
    region?: BoxRect;
    /** Part of the reference to show, in its own pixels. */
    crop?: BoxRect;
}
/** Place a reference raster next to the artwork, or translucently over it. */
export declare function addReference(root: SvgNode, image: EmbeddedImage, mode: ReferenceMode, opacity: number, options?: ReferenceOptions): SvgNode;
//# sourceMappingURL=svg-proof.d.ts.map