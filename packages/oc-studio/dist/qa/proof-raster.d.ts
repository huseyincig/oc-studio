import type { Raster } from "./proof-png.js";
export type Color = readonly [number, number, number, number];
export declare const WHITE: Color;
export declare const BLACK: Color;
export declare const PANEL: Color;
export declare function createRaster(width: number, height: number, color?: Color): Raster;
/** Source-over blend of one straight-alpha color onto a pixel. */
export declare function blendPixel(target: Raster, x: number, y: number, r: number, g: number, b: number, a: number): void;
export declare function fillRect(target: Raster, x: number, y: number, width: number, height: number, color: Color): void;
export declare function checker(target: Raster, x: number, y: number, width: number, height: number, size?: number): void;
export declare function draw(target: Raster, source: Raster, x: number, y: number): void;
/** Area average, weighted by alpha; upscaling repeats pixels. */
export declare function resize(source: Raster, width: number, height: number): Raster;
/** Scales down to fit a box, keeping the aspect ratio; small images stay as they are. */
export declare function fit(source: Raster, maxWidth: number, maxHeight: number): Raster;
export interface Contained {
    image: Raster;
    /** Where the scaled source lies inside `image`. */
    left: number;
    top: number;
    width: number;
    height: number;
}
/** Scales uniformly to fill one side of the frame and centres on `color`; source alpha is kept. */
export declare function containOnto(source: Raster, width: number, height: number, color: Color): Contained;
export declare function crop(source: Raster, x: number, y: number, width: number, height: number): Raster;
//# sourceMappingURL=proof-raster.d.ts.map