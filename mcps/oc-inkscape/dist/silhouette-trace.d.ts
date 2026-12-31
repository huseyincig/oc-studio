/** Single outer contour of a PNG cut-out, inserted as a dashed non-printing guide path. */
import type { BoxRect, Point } from "./types.js";
export interface Silhouette {
    points: Point[];
    width: number;
    height: number;
    mode: "alpha" | "corner-bg";
    /** No subject was separated: the outline is essentially the image frame. */
    fullFrame: boolean;
}
/** Ramer-Douglas-Peucker on a closed ring, split at the vertex farthest from the first. */
export declare function simplifyRing(points: Point[], tolerance: number, budget?: number): Point[];
export declare function traceSilhouette(png: Uint8Array, options: {
    alphaThreshold: number;
    simplifyTolerance: number;
}): Silhouette;
export interface GuideOptions {
    targetRegion?: BoxRect;
    layerId: string;
    smooth: boolean;
}
/** Fit the image frame into the target (meet, centred) and add the outline to the guide layer. */
export declare function addSilhouetteGuide(svg: string, silhouette: Silhouette, options: GuideOptions): {
    svg: string;
    pathId: string;
    bounds: BoxRect;
};
//# sourceMappingURL=silhouette-trace.d.ts.map