/** Analytical bounding boxes for SVG path data (`d`) and point lists. */
import type { BoxRect } from "./types.js";
interface Point {
    x: number;
    y: number;
}
/** Compute an analytical bounding box for SVG path data (`d`) across all commands. */
export declare function computePathBounds(d: string): BoxRect | null;
export interface TracedPathSubpath {
    points: Point[];
    closed: boolean;
}
/**
 * Flatten path data into drawable subpath point lists for segment-level
 * geometry checks. Curves are sampled; arcs are approximated by their chord.
 * A closed (`Z`) subpath carries `closed: true` and already ends with its
 * start point appended, so the closing segment is present in `points`.
 */
export declare function tracePathSubpaths(d: string): TracedPathSubpath[];
/** Compute the bounding box of a polyline/polygon `points` value or point array. */
export declare function computePointsBounds(points: string | Point[] | undefined): BoxRect | null;
export {};
//# sourceMappingURL=svg-path-bounds.d.ts.map