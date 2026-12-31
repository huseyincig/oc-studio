import type { EmbeddedImage } from "./image-source.js";
import { type SvgNode } from "./svg-xml.js";
export type ProofMode = "normal" | "silhouette" | "wireframe" | "logo_sheet";
export declare const PROOF_MODES: ProofMode[];
export interface ProofReport {
    truncated?: boolean;
}
export declare function buildProof(source: SvgNode, mode: ProofMode, report?: ProofReport): SvgNode;
export type ReferenceMode = "side_by_side" | "overlay";
/** Place a reference raster next to the artwork, or translucently over it. */
export declare function addReference(root: SvgNode, image: EmbeddedImage, mode: ReferenceMode, opacity: number): SvgNode;
//# sourceMappingURL=svg-proof.d.ts.map