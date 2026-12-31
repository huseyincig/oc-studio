/** Real Inkscape `effect` keys and default control geometry for Live Path Effects. */
import type { BoxRect, LpeKind } from "./types.js";

const RENAMED: Partial<Record<LpeKind, string>> = {
  bend: "bend_path", power_stroke: "powerstroke", rotate_copies: "copy_rotate",
  pattern_along_path: "skeletal", perspective_envelope: "perspective-envelope",
};
export const lpeEffectKey = (kind: LpeKind): string => RENAMED[kind] ?? kind;
export const LPE_RECOMPUTE_NOTE =
  "The effect is attached but `d` was not recomputed by this server, so headless render/export may show the original path. Bake it by opening the file in Inkscape and saving, then verify with doc_render_preview.";

/** Defaults derived from the target's bounds so the effect has usable control geometry. */
export function lpeDefaults(kind: LpeKind, bounds: BoxRect | null): Record<string, string | number | boolean> {
  const x = bounds?.x ?? 0, y = bounds?.y ?? 0, width = bounds?.width || 1, height = bounds?.height || 1;
  const right = x + width, bottom = y + height, midX = x + width / 2, midY = y + height / 2;
  const n = (value: number): string => String(Math.round(value * 1000) / 1000);
  const point = (px: number, py: number): string => `${n(px)},${n(py)}`;
  const line = (x1: number, y1: number, x2: number, y2: number): string => `M ${point(x1, y1)} L ${point(x2, y2)}`;
  switch (kind) {
    case "fillet_chamfer": return { radius: 8, unit: "px" };
    case "roughen": return { roughness: 1, iterations: 2 };
    case "offset": return { offset: 4, unit: "px" };
    case "bend": return { bendpath: line(x, midY, right, midY), prop_scale: 1, scale_y_rel: false, vertical: false };
    case "power_stroke": return {
      offset_points: "0,4 | 0.5,8", interpolator_type: "CubicBezierJohan", start_linecap_type: "zerowidth",
      end_linecap_type: "zerowidth", linejoin_type: "extrp_arc", sort_points: true, scale_width: 1,
    };
    case "rotate_copies": return { num_copies: 6, origin: point(midX, midY), starting_point: point(right, midY), starting_angle: 0, copies_to_360: true, method: "normal" };
    case "pattern_along_path": return {
      pattern: `M 0,0 L 5,-2 L 10,0 L 5,2 Z`, copytype: "repeated", prop_scale: 1, scale_y_rel: false, spacing: 0, normal_offset: 0, tang_offset: 0, vertical_pattern: false,
    };
    case "envelope": return { bendpath1: line(x, y, right, y), bendpath2: line(right, y, right, bottom), bendpath3: line(x, bottom, right, bottom), bendpath4: line(x, y, x, bottom), xx: true, yy: true };
    case "perspective_envelope": return {
      up_left_point: point(x, y), up_right_point: point(right, y), down_left_point: point(x, bottom), down_right_point: point(right, bottom),
      deform_type: "perspective", horizontal_mirror: false, vertical_mirror: false,
    };
    default: return {};
  }
}
/** `[[t, width], ...]` or the native `t,width | t,width` string. */
export function formatOffsetPoints(value: unknown): string {
  const pairs = typeof value === "string" ? value.split("|").map((pair) => pair.split(",").map((part) => part.trim())) : Array.isArray(value) ? value : [];
  const valid = pairs.length > 0 && pairs.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((part) => String(part) !== "" && Number.isFinite(Number(part))));
  if (!valid) throw new Error('powerstroke offset_points must be [[position, width], ...] or "position,width | position,width".');
  return (pairs as unknown[][]).map(([t, width]) => `${Number(t)},${Number(width)}`).join(" | ");
}
