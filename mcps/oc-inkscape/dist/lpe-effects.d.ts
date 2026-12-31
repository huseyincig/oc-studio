/** Real Inkscape `effect` keys and default control geometry for Live Path Effects. */
import type { BoxRect, LpeKind } from "./types.js";
export declare const lpeEffectKey: (kind: LpeKind) => string;
export declare const LPE_RECOMPUTE_NOTE = "The effect is attached but `d` was not recomputed by this server, so headless render/export may show the original path. Bake it by opening the file in Inkscape and saving, then verify with doc_render_preview.";
/** Defaults derived from the target's bounds so the effect has usable control geometry. */
export declare function lpeDefaults(kind: LpeKind, bounds: BoxRect | null): Record<string, string | number | boolean>;
/** `[[t, width], ...]` or the native `t,width | t,width` string. */
export declare function formatOffsetPoints(value: unknown): string;
//# sourceMappingURL=lpe-effects.d.ts.map