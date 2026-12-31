import type { Raster } from "./proof-png.js";
import type { Crop, Insets, SafeZonePreset } from "./proof-types.js";
export interface Sheet {
    image: Raster;
    metrics: Record<string, unknown>;
    notes: string[];
}
/** Input order is swipe order. */
export declare function contactSheet(count: number, load: (index: number) => Promise<Raster>, feedStrip: boolean): Promise<Sheet>;
/** Takes ownership of both rasters: they are flattened in place so no full-size copy is made. */
export declare function compareSheet(reference: Raster, source: Raster): Sheet;
export declare function detailCrops(source: Raster, crops: Crop[]): Sheet;
export declare function alphaMatte(source: Raster): Sheet;
export declare function safeZoneOverlay(source: Raster, preset?: SafeZonePreset, margins?: Insets): Sheet;
//# sourceMappingURL=proof-sheets.d.ts.map