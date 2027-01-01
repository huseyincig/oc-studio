/** Declared parameters of the layer, paint and filter tools, plus the value checks that mirror the bridge. */
import type { JsonObject } from "./types.js";

export const BLEND_MODES = ["normal", "multiply", "screen", "overlay", "soft_light_svg", "soft_light", "hard_light", "dodge", "burn", "add", "darken", "lighten", "color", "hue", "saturation", "luminize", "erase"];
const BLEND_ALIASES: Record<string, string> = { addition: "add", linear_dodge: "add", color_dodge: "dodge", color_burn: "burn", luminosity: "luminize", softlight: "soft_light", hardlight: "hard_light" };
export const BRUSH_TIPS = ["round", "soft", "chalk", "bristle", "charcoal", "watercolor", "dry_brush", "ink"];
export const MIRROR_MODES = ["x", "y", "both"];
export const GUIDE_KINDS = ["perspective_1pt", "perspective_2pt", "head_proportions", "grid", "thirds"];

const num = (description?: string, extra: JsonObject = {}): JsonObject => ({ type: "number", ...(description ? { description } : {}), ...extra });
const str = (description?: string, extra: JsonObject = {}): JsonObject => ({ type: "string", ...(description ? { description } : {}), ...extra });
const bool = (description?: string): JsonObject => ({ type: "boolean", ...(description ? { description } : {}) });
const unit = (description?: string): JsonObject => num(description, { minimum: 0, maximum: 1 });
const point = (description: string): JsonObject => ({ description: `${description} [x, y] or {x, y}.` });
const list = (description: string, extra: JsonObject = {}): JsonObject => ({ type: "array", description, ...extra });

const GRADIENT_PROPERTIES: Record<string, JsonObject> = {
  from: point("Gradient start / radial centre"), to: point("Gradient end / radial edge"),
  colors: list("Evenly spaced gradient colors (#rrggbb)."),
  stops: list("Gradient stops {offset 0..1, color, opacity?}; overrides colors."),
  gradientType: str(undefined, { enum: ["linear", "radial"] }),
};

export const LAYER_PROPERTIES: Record<string, JsonObject> = {
  layer: str("Existing layer to act on (default: active layer). add_clipping_group: base layer; masks: layer to mask."),
  name: str("Name of the new layer, mask or group."), newName: str("Rename target."), parent: str("Group that receives the new layer."),
  target: str("reorder_layer: place above this layer."), direction: str("reorder_layer without target.", { enum: ["up", "down", "top", "bottom"] }),
  visible: bool(), opacity: unit(), blendMode: str("Krita composite op.", { enum: BLEND_MODES }),
  inheritAlpha: bool("Clip to the layers below in the same group."), alphaLocked: bool(), locked: bool(), animated: bool(),
  passThrough: bool("Group layers only; pass-through disables group clipping."),
  path: str("Workspace file for import_file_layer / import_reference_layer."),
  filter: str("add_filter_layer/add_filter_mask: levels, curves, gradientmap, noise, gaussian_blur, unsharp_mask, ..."),
  config: { type: "object", description: "Filter properties for add_filter_layer/add_filter_mask (see describe_filter)." },
  children: list("add_clipping_group: layer names clipped to the base; missing ones are created.", { items: { type: "string" } }),
  x: num("Canvas x. transform_layer/import_reference_layer: new left edge; head_proportions: centre line."),
  y: num("Canvas y. transform_layer/import_reference_layer: new top edge; head_proportions: top of head."),
  width: num("crop_canvas/resize_canvas width."), height: num("Canvas op height; head_proportions figure height."),
  scaleX: num("transform_layer / transform mask / reference scale."), scaleY: num(), rotate: num("Degrees clockwise."), flipH: bool(), flipV: bool(),
  rotateDeg: num("add_transform_mask: degrees clockwise."), translateX: num("add_transform_mask offset px."), translateY: num(),
  shearX: num("add_transform_mask shear factor."), shearY: num(),
  fit: str("Scale to the canvas.", { enum: ["contain", "cover"] }),
  guide: str("add_guide_layer kind.", { enum: GUIDE_KINDS }),
  vanishingPoint: point("perspective_1pt vanishing point"), vanishingPoints: list("perspective_2pt: two points."),
  horizonY: num(), rays: num("Perspective rays per vanishing point (4..180)."), heads: num("head_proportions head count (default 7.5)."),
  columns: num("grid columns."), rows: num("grid rows."), color: str("Guide color."), strokeWidth: num("Guide line width."),
  ...GRADIENT_PROPERTIES,
};

export const PAINT_PROPERTIES: Record<string, JsonObject> = {
  layer: str("Target paint layer or transparency mask (default: active layer)."), name: str("set_brush: preset name."),
  brush: str(), preset: str("Native Krita preset (native strokes are disabled by default)."), fallback: str(undefined, { enum: ["raster"] }),
  points: list("Stroke/shape points [x, y, pressure?] or {x, y, pressure?}; pressure 0..1.", { maxItems: 4096 }),
  size: num("Brush diameter in px."), color: str("#rrggbb"), opacity: unit("Applied once to the whole stroke/fill/shape."), flow: unit(),
  hardness: unit("Dab edge: 1 crisp, 0 fully soft."), spacing: num("Dab spacing as a fraction of size (0.01..10)."), scatter: num("Random offset as a fraction of size (0..5)."),
  tip: str(undefined, { enum: BRUSH_TIPS }), wetEdge: unit("watercolor dark pigment rim (default 0.8)."), grain: unit("Seeded paper texture."), seed: num("Makes scatter/grain/bristle repeatable."),
  mirror: str("Symmetry painting.", { enum: MIRROR_MODES }), axis: { description: "Mirror axis coordinate, or {x, y}; default canvas centre." },
  sizePressure: unit("How much pressure drives size (default 1)."), opacityPressure: unit("How much pressure drives opacity (default 0)."),
  minSize: unit("Smallest size as a fraction of size at pressure 0."), smoothing: bool("Spline through points (default true)."),
  strength: unit("smudge drag strength."),
  shape: str("paint_shape.", { enum: ["rect", "ellipse", "line", "polygon", "polyline"] }),
  fill: str("Fill color."), stroke: { description: "paint_shape outline color; paint_stroke/erase_stroke alias of points." }, strokeWidth: num(),
  x: num("flood_fill seed x, or shape left."), y: num("flood_fill seed y, or shape top."), width: num("Shape width."), height: num("Shape height."),
  tolerance: num("flood_fill color tolerance 0..255 (default 16)."), sampleLayer: str("flood_fill: find the region on this layer, paint on `layer`."),
  gapClose: num("flood_fill: close line gaps up to about twice this radius (0..32)."),
  bounds: { description: "[x, y, width, height] or {x, y, width, height}." }, rect: {}, ellipse: {},
  mode: str("Selection mode.", { enum: ["replace", "add", "subtract", "intersect"] }), radius: num(), xRadius: num(), yRadius: num(),
  query: str("list_brush_presets search."), limit: num(),
  ...GRADIENT_PROPERTIES,
};

export const FILTER_PROPERTIES: Record<string, JsonObject> = {
  layer: str("Layer to filter (nonDestructive adds a filter mask to it)."), parent: str("Group that receives a new filter layer."),
  name: str("Filter layer/mask name."), filter: str("Filter name for describe_filter."), nonDestructive: bool("Default true."),
  config: { type: "object", description: "Raw filter properties (see describe_filter)." },
  curves: { description: "Curve string for master, or {master, red, green, blue, ...}." },
  master: { description: "Curve \"x,y;x,y;\" in 0..1 or [[x, y], ...]." }, red: {}, green: {}, blue: {},
  levels: {}, hsv: {}, balance: {}, blur: {}, sharpen: {}, colorSpace: {},
};

export function normalizeBlendMode(value: unknown): string {
  const raw = String(value).trim().toLowerCase().replace(/[\s-]/g, "_"), name = BLEND_ALIASES[raw] ?? raw;
  if (!BLEND_MODES.includes(name)) throw new Error(`Unknown blendMode "${String(value)}". Use one of: ${BLEND_MODES.join(", ")}.`);
  return name;
}

export function validateBrushParams(op: JsonObject, prefix: string): void {
  for (const [key, allowed] of [["tip", BRUSH_TIPS], ["mirror", MIRROR_MODES]] as const) {
    if (op[key] !== undefined && !allowed.includes(op[key] as string)) throw new Error(`${prefix}\`${key}\` must be one of: ${allowed.join(", ")}.`);
  }
  for (const key of ["hardness", "grain", "sizePressure", "opacityPressure", "minSize", "strength", "wetEdge"]) {
    const value = op[key];
    if (value !== undefined && (typeof value !== "number" || !(value >= 0 && value <= 1))) throw new Error(`${prefix}\`${key}\` must be between 0 and 1.`);
  }
  if (op.op === "flood_fill" && (op.x === undefined) !== (op.y === undefined)) throw new Error(`${prefix}flood_fill needs both \`x\` and \`y\`.`);
}
