/** Declared parameters of the layer, paint and filter tools, plus the value checks that mirror the bridge. */
import type { JsonObject } from "./types.js";
export declare const BLEND_MODES: string[];
export declare const BRUSH_TIPS: string[];
export declare const MIRROR_MODES: string[];
export declare const GUIDE_KINDS: string[];
export declare const LAYER_PROPERTIES: Record<string, JsonObject>;
export declare const PAINT_PROPERTIES: Record<string, JsonObject>;
export declare const FILTER_PROPERTIES: Record<string, JsonObject>;
export declare function normalizeBlendMode(value: unknown): string;
export declare function validateBrushParams(op: JsonObject, prefix: string): void;
//# sourceMappingURL=tool-schemas.d.ts.map