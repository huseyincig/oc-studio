/** 2D affine matrices for SVG `transform` attributes. */
import type { BoxRect, Point } from "./types.js";
import type { SvgNode } from "./svg-xml.js";
export interface Matrix {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    f: number;
}
export declare const IDENTITY: Matrix;
export declare function multiplyMatrix(a: Matrix, b: Matrix): Matrix;
export declare function parseTransform(attr: string | undefined): Matrix;
export declare function invertMatrix(m: Matrix): Matrix;
export declare function applyMatrix(m: Matrix, p: Point): Point;
/** Product of every ancestor `transform`, excluding the node's own. */
export declare function ancestorMatrix(node: SvgNode): Matrix;
export declare function transformRect(rect: BoxRect, m: Matrix): BoxRect;
export declare function unionBoxes(rects: BoxRect[]): BoxRect | null;
//# sourceMappingURL=svg-matrix.d.ts.map