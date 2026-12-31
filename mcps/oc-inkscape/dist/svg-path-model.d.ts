/** Absolute-coordinate segment model of SVG path data: parsing, serialization, arc math and flattening. */
import type { Point } from "./types.js";
export interface Segment {
    type: "L" | "C" | "Q" | "A";
    end: Point;
    c1?: Point;
    c2?: Point;
    arc?: {
        rx: number;
        ry: number;
        rotation: number;
        large: number;
        sweep: number;
    };
    /** Straight edge that `Z` draws on its own; omitted when serializing. */
    implicit?: boolean;
}
export interface Subpath {
    start: Point;
    segments: Segment[];
    closed: boolean;
}
export interface PathCommand {
    command: string;
    values: number[];
}
export interface ParsedPath {
    subpaths: Subpath[];
    commands: PathCommand[];
}
export declare const samePoint: (a: Point, b: Point) => boolean;
export declare const distance: (a: Point, b: Point) => number;
export declare const lerp: (a: Point, b: Point, t: number) => Point;
export declare function parsePathData(d: string): ParsedPath;
export declare function formatCoordinate(value: number): string;
export declare function serializePath(subpaths: Subpath[]): string;
export declare const segmentStart: (subpath: Subpath, index: number) => Point;
interface ArcCenter {
    cx: number;
    cy: number;
    rx: number;
    ry: number;
    phi: number;
    theta: number;
    delta: number;
}
/** Endpoint-to-center conversion (SVG 1.1 F.6.5); `null` when the arc degenerates to a line. */
export declare function arcCenter(from: Point, segment: Segment): ArcCenter | null;
export declare function arcPoint(c: ArcCenter, theta: number): Point;
/** Exact cubic form of a line or quadratic, or a quarter-arc approximation of an arc. */
export declare function toCubics(from: Point, segment: Segment): Segment[];
export declare function segmentPoint(from: Point, segment: Segment, t: number): Point;
/** Polyline approximation; straight segments stay exact, curves are sampled. */
export declare function flattenSubpath(subpath: Subpath, samples?: number): Point[];
/** Shoelace area; positive means visually clockwise in SVG's y-down space. */
export declare function signedArea(points: Point[]): number;
export declare const nodeCountOf: (subpath: Subpath) => number;
/** Outgoing and incoming segment indexes of a node (`undefined` at open ends). */
export declare function adjacentSegments(subpath: Subpath, node: number): {
    into?: number;
    out?: number;
};
export interface NodeHandles {
    point: Point;
    in?: Point;
    out?: Point;
    type: "smooth" | "cusp" | "corner" | "end";
}
export declare function describeNode(subpath: Subpath, node: number): NodeHandles;
export {};
//# sourceMappingURL=svg-path-model.d.ts.map