/** Non-printing reference guide layers: kept in the working document, ignored by audits, removed from proofs and exports. */
import type { SvgNode } from "./svg-xml.js";
export declare const GUIDE_ATTR = "data-oc-guide";
export declare const isGuideNode: (node: SvgNode) => boolean;
/** Drop every guide subtree in place; returns whether the document had one. */
export declare function removeGuides(node: SvgNode): boolean;
//# sourceMappingURL=svg-guide.d.ts.map