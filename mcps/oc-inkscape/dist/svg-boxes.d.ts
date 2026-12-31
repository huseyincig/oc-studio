/** Root-space element bounds: analytical estimates, preferring live Inkscape geometry when available. */
import type { BoundingBox, BoxRect, InkscapeBinary } from "./types.js";
import { type InkscapeRunOptions } from "./inkscape-runner.js";
import { type SvgNode } from "./svg-xml.js";
export declare function localBox(node: SvgNode, root: SvgNode): BoxRect | null;
/** Root-space bounds of one rendered node (groups are the union of their children). */
export declare function nodeRootBox(root: SvgNode, node: SvgNode): BoxRect | null;
export declare function analyticalBoxes(svgXml: string): Record<string, BoundingBox>;
export declare function loadBoxes(binary: InkscapeBinary | null, svgPath: string, svgXml: string, viewBox: string, options: InkscapeRunOptions): Promise<{
    boxes: Record<string, BoundingBox>;
    source: "inkscape" | "analytical";
}>;
export interface Measurement {
    from: string;
    to: string;
    dx: number;
    dy: number;
    centerDistance: number;
    angleDeg: number;
    horizontalGap: number;
    verticalGap: number;
    edgeDistance: number;
    boxes: {
        from: BoxRect;
        to: BoxRect;
    };
}
/** Center vector/angle (screen degrees, clockwise from +x) and bounding-box gaps; negative gaps mean overlap. */
export declare function measureBoxes(from: string, a: BoxRect, to: string, b: BoxRect): Measurement;
//# sourceMappingURL=svg-boxes.d.ts.map