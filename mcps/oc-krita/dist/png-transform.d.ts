export interface PreviewRegion {
    x: number;
    y: number;
    width: number;
    height: number;
}
export type PreviewMode = "normal" | "grayscale" | "silhouette" | "flip_horizontal";
export declare const PREVIEW_MODES: PreviewMode[];
export interface PreviewTransformResult {
    transformed: boolean;
    width: number;
    height: number;
    reason?: string;
}
/** Crop, downscale and/or apply an inspection mode to a PNG preview in place; report state and dimensions. */
export declare function transformPngPreview(filePath: string, region: PreviewRegion | undefined, maxDimension: number | undefined, mode?: PreviewMode): PreviewTransformResult;
//# sourceMappingURL=png-transform.d.ts.map