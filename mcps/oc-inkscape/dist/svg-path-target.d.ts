/** Resolve `<path>` targets and apply pure-TS geometry edits to them. */
import type { PathEdit } from "./types.js";
import { type PathEditResult } from "./svg-path-edit.js";
import { type SvgNode } from "./svg-xml.js";
export declare function pathTarget(root: SvgNode, targetId: string): SvgNode;
export declare function editPathElement(root: SvgNode, target: SvgNode, edits: PathEdit[]): PathEditResult & {
    changed: boolean;
};
/** Grow (positive) or shrink (negative) paths by a distance in root user units (mean scale under skewed transforms). */
export declare function offsetPathElements(svgXml: string, targetIds: string[], distance: number): {
    svg: string;
    changed: boolean;
};
//# sourceMappingURL=svg-path-target.d.ts.map