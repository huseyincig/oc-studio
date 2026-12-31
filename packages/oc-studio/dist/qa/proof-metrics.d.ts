/** Luminance measurements on stored pixel values (WCAG 2.1 relative luminance, sRGB assumed). */
import type { Raster } from "./proof-png.js";
import type { Sheet } from "./proof-sheets.js";
import type { Region } from "./proof-types.js";
export declare function valueProof(source: Raster): Sheet;
export declare function regionContrast(source: Raster, regions: Region[]): Record<string, unknown>;
//# sourceMappingURL=proof-metrics.d.ts.map