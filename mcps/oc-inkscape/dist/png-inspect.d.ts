/**
 * Pure Node.js PNG inspection (`node:zlib`) and non-destructive preview guide
 * overlay builder. Scans 8-bit gray/gray-alpha/RGB/RGBA PNGs, unfilters all
 * five scanline filters and reports blankness plus near-white pixel ratio.
 */
import type { BoxRect, CanvasPresetName, PngInspection } from "./types.js";
export declare const PNG_SIGNATURE: readonly [137, 80, 78, 71, 13, 10, 26, 10];
export declare const NEAR_WHITE_THRESHOLD = 242;
export declare const NEAR_WHITE_RATIO_THRESHOLD = 0.95;
export declare const PREVIEW_GUIDES_GROUP_ID = "__oc_preview_guides";
export declare function pixelChannels(row: Uint8Array, x: number, colorType: number): [number, number, number, number];
/** Decode an 8-bit non-interlaced PNG, passing each unfiltered scanline to `onRow`. */
export declare function decodePngRows(buffer: Buffer | Uint8Array, onRow: (row: Uint8Array, y: number, colorType: number, width: number, height: number) => void, maxPixels?: number): Pick<PngInspection, "width" | "height" | "bitDepth" | "colorType" | "sizeBytes">;
/** Inspect an in-memory PNG buffer for dimensions, blankness and near-white ratio. */
export declare function inspectPngBuffer(buffer: Buffer | Uint8Array): PngInspection;
/**
 * Return `buf` with a standard sRGB chunk inserted directly after IHDR when
 * the PNG carries neither an `sRGB` nor an `iCCP` chunk. Pixel (IDAT) bytes
 * are never altered; structurally invalid or truncated buffers (those without
 * at least one IDAT chunk and a terminating IEND chunk) are returned unchanged.
 */
export declare function ensurePngSrgbChunk(buf: Buffer): Buffer;
/** Inspect a PNG file on disk. */
export declare function inspectPngFile(filePath: string): PngInspection;
export interface PreviewOverlayOptions {
    grid?: boolean;
    minorGrid?: boolean;
    majorStep?: number;
    minorStep?: number;
    gridStep?: number;
    gridSpacing?: number;
    safeZone?: boolean | CanvasPresetName | null;
    preset?: CanvasPresetName;
    safeMarginRatio?: number;
    gridColor?: string;
    minorColor?: string;
    safeZoneColor?: string;
    labelColor?: string;
    fontSize?: number;
}
/**
 * Build a non-destructive `<g id="__oc_preview_guides">` overlay for a
 * temporary preview SVG copy. Supports labeled major/minor grid lines and
 * social safe zones (`ig_story_9x16` UI zones; 5% margin presets).
 */
export declare function buildPreviewOverlaySvg(width: number, height: number, viewBox: BoxRect | string, options?: PreviewOverlayOptions): string;
//# sourceMappingURL=png-inspect.d.ts.map