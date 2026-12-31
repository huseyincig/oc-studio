/** 8-bit straight-alpha RGBA pixels, row by row. */
export interface Raster {
    width: number;
    height: number;
    data: Buffer;
}
export declare const MAX_PIXELS = 64000000;
export declare const MAX_SIDE = 16384;
/** Chunks of a PNG up to IEND; stops at the first truncated one. */
export declare function pngChunks(bytes: Buffer): Generator<{
    type: string;
    data: Buffer;
}>;
/** undefined: not a PNG this reader handles (corrupt, interlaced or above the pixel cap). */
export declare function decodePng(bytes: Buffer): Raster | undefined;
export declare function encodePng({ width, height, data }: Raster): Buffer;
//# sourceMappingURL=proof-png.d.ts.map