/** Geometric diagnostics over SVG path data. */
import type { BoxRect, Point } from "./types.js";
import { type PathCommand } from "./svg-path-model.js";
export type Winding = "cw" | "ccw" | null;
export interface PathReport {
    nodeCount: number;
    subpathCount: number;
    openSubpaths: number;
    windingOrder: Winding;
    bbox: BoxRect;
    subpaths: Array<{
        index: number;
        closed: boolean;
        nodeCount: number;
        windingOrder: Winding;
        bbox: BoxRect;
        nodes: Array<{
            index: number;
            x: number;
            y: number;
            type: string;
            in?: Point;
            out?: Point;
        }>;
    }>;
    commands: PathCommand[];
    commandCount: number;
    /** True when `subpaths`, `nodes` or `commands` were cut off; the counts stay complete. */
    truncated: boolean;
    selfIntersections: {
        count: number;
        points: Point[];
        truncated: boolean;
    };
    microSlivers: Array<{
        subpath: number;
        segment: number;
        length: number;
    }>;
}
export declare function inspectPathData(d: string): PathReport;
//# sourceMappingURL=svg-path-analyze.d.ts.map