/** Transforms, lengths and outlines of SVG shapes, in root user units. */
import type { XmlElement } from "./proof-xml.js";
export type Matrix = [number, number, number, number, number, number];
export type Box = [number, number, number, number];
export declare const IDENTITY: Matrix;
export declare const MAX_TRANSFORM_LENGTH = 4096;
/** A length in user units at 96 dpi; undefined for font-relative units or a percentage of an unknown viewport. */
export declare function resolveLength(value: string, percentOf: number | undefined): number | undefined;
export declare const multiply: (m: Matrix, n: Matrix) => Matrix;
export declare const numbers: (value: string | undefined) => number[];
export declare function parseTransform(value: string): Matrix;
export declare function transformed(matrix: Matrix, points: number[]): Box | undefined;
export declare const corners: (x: number, y: number, width: number, height: number) => number[];
export interface Viewport {
    width: number;
    height: number;
}
/** A geometry attribute: 0 when absent, undefined when it cannot be resolved. */
export declare function coordinate(element: XmlElement, name: string, axis: "x" | "y" | "r", viewport: Viewport | undefined): number | undefined;
/** Untransformed outline points; undefined for elements or lengths this audit does not measure. */
export declare function outline(element: XmlElement, viewport: Viewport | undefined): number[] | undefined;
//# sourceMappingURL=proof-svg-geometry.d.ts.map