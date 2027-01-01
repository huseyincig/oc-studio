import type { JsonObject } from "./types.js";
export declare const PAINT_MODES: string[];
export declare const TONE_RANGES: string[];
export declare const STROKE_METHODS: string[];
export declare const NUMERIC_LIMITS: {
    readonly exposure: readonly [0, 100];
    readonly pressure: readonly [0, 100];
    readonly brushSize: readonly [1, 1000];
    readonly hardness: readonly [0, 1];
    readonly opacity: readonly [0, 100];
    readonly lineWidth: readonly [0.1, 1000];
};
/** Validate one paint or path edit op in place; other kinds are left untouched. */
export declare function prepareVectorPaintOp(workspaceRoot: string, kind: string, op: JsonObject, label: string): void;
export declare function assertPathSelectionArgs(args: JsonObject): void;
//# sourceMappingURL=paint-path-input.d.ts.map