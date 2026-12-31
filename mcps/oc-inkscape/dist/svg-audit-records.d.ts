/** Flatten a document into painted-shape records (paint order, inherited style, geometry) for the audit. */
import type { BoundingBox, BoxRect, Point } from "./types.js";
import { type SvgNode } from "./svg-xml.js";
import { type Matrix } from "./svg-matrix.js";
export interface BoxRecord {
    node: SvgNode;
    id?: string;
    tag: string;
    box: BoxRect;
    localBox: BoxRect;
    fill: string;
    fillOpacity: number;
    stroke: string;
    strokeWidth: number;
    strokeOpacity: number;
    opacity: number;
    matrix: Matrix;
    fontFamily: string;
    fontSize: number;
    fontWeight: string;
    text: string;
    lines: string[];
    order: number;
    hidden: boolean;
    background: boolean;
    /** Product of this element's and every ancestor's `opacity`. */
    effectiveOpacity: number;
    /** A clip-path or mask on the element or an ancestor. */
    clipped: boolean;
    /** Text laid out inside a `shape-inside` container. */
    flowed: boolean;
    fillRule: string;
    nonScalingStroke: boolean;
    /** `box` came from live geometry. */
    real: boolean;
    /** `localBox` is a character-count estimate (only meaningful for text). */
    estimated: boolean;
}
export declare const matrixScale: (matrix: Matrix) => number;
/** Downsample point runs to a shared cap, keeping every run's endpoints. */
export declare function capPoints(runs: Point[][]): {
    runs: Point[][];
    capped: boolean;
};
export declare function localName(name: string): string;
export declare function textLinesOf(node: SvgNode): string[];
export declare function isBoldWeight(value: string | number | undefined): boolean;
export declare function fallbackTextBox(node: SvgNode, fontSize: number, anchor: string): BoxRect | null;
export declare function fallbackShapeBox(tag: string, node: SvgNode): BoxRect | null;
export declare function collectBoxRecords(root: SvgNode, boxMap: Map<string, BoundingBox>): BoxRecord[];
export declare function isPaintNone(value: string): boolean;
export interface LeaderSegment {
    a: Point;
    b: Point;
}
export declare function parsePointList(raw: string | undefined): Point[];
export interface LeaderGeometry {
    segments: LeaderSegment[];
    ends: Point[];
    closed: boolean;
    closedFilled: boolean;
    capped: boolean;
}
/** Root-space stroke segments and endpoints for a line/polyline/path record (empty for other shapes). */
export declare function leaderSegments(record: BoxRecord): LeaderGeometry;
//# sourceMappingURL=svg-audit-records.d.ts.map