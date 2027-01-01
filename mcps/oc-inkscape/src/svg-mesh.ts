/** SVG 2 `<meshgradient>` builder in the row / patch / stop form Inkscape edits natively. */
import type { BoxRect, CreateMeshGradientOp } from "./types.js";
import { localBox } from "./svg-boxes.js";
import { createElement, formatStyle, getCanvasMetrics, type SvgNode } from "./svg-xml.js";

const MAX_PATCHES_PER_AXIS = 16;
const NAMED = new Set(("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan "
  + "darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet "
  + "deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki "
  + "lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen "
  + "magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy "
  + "oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue "
  + "saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent").split(" "));
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const NUM = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const FUNCTIONAL = /^(rgb|hsl)a?\(\s*(.*?)\s*\)$/i;
// Legacy comma syntax, or CSS4 space syntax with an optional "/ alpha".
const ARGUMENTS = [String.raw`\s*,\s*`, String.raw`\s+`].map((separator, css4) => new RegExp(
  `^(${NUM}(?:deg|%)?)${separator}(${NUM}%?)${separator}(${NUM}%?)(?:${css4 ? String.raw`\s*/\s*` : separator}(-?${NUM}%?))?$`, "i"));

const fmt = (value: number): string => String(Math.round(value * 1e6) / 1e6 || 0);
function fail(message: string): never { throw new Error(message); }

function count(value: unknown, name: "rows" | "cols"): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_PATCHES_PER_AXIS
    ? value : fail(`${name} must be an integer from 1 to ${MAX_PATCHES_PER_AXIS}`);
}
function coordinate(value: unknown, name: string): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fail(`${name} must be a finite number`);
}
function size(value: unknown, name: string): number {
  return coordinate(value, name) > 0 ? value as number : fail(`${name} must be positive`);
}
/** Inkscape 1.4 reads `stop-color` with its legacy parser, so alpha has to travel in `stop-opacity`. */
function legacyColor(color: string): { color: string; alpha: number } | null {
  if (color.toLowerCase() === "transparent") return { color: "#000000", alpha: 0 };
  if (HEX.test(color) || NAMED.has(color.toLowerCase())) return { color, alpha: 1 };
  const [, name, body] = FUNCTIONAL.exec(color) ?? [];
  const parts = name ? ARGUMENTS[0].exec(body) ?? ARGUMENTS[1].exec(body) : null;
  if (!parts) return null;
  const [, first, second, third, alphaText = "1"] = parts, rgb = name.toLowerCase() === "rgb";
  if (rgb ? /deg/i.test(first) : first.endsWith("%")) return null;
  const channel = (text: string): number => Math.min(255, Math.round(parseFloat(text) * (text.endsWith("%") ? 2.55 : 1) + 1e-9));
  const percent = (text: string): string => `${fmt(Math.min(100, parseFloat(text)))}%`;
  const alpha = Math.max(0, Math.min(1, parseFloat(alphaText) / (alphaText.endsWith("%") ? 100 : 1)));
  return {
    color: rgb ? `rgb(${[first, second, third].map(channel).join(", ")})` : `hsl(${fmt(parseFloat(first) % 360)}, ${percent(second)}, ${percent(third)})`,
    alpha,
  };
}
function stopStyle(entry: unknown, at: string): string {
  const object = typeof entry === "object" && entry !== null ? entry as { color?: unknown; opacity?: unknown } : { color: entry };
  const color = typeof object.color === "string" ? object.color.trim() : "", opacity = object.opacity ?? 1;
  const parsed = legacyColor(color) ?? fail(`Invalid color at ${at}: use #rgb, #rrggbb, rgb(), hsl() or a CSS color name`);
  if (typeof opacity !== "number" || !(opacity >= 0 && opacity <= 1)) fail(`opacity at ${at} must be between 0 and 1`);
  return formatStyle({ "stop-color": parsed.color, "stop-opacity": fmt(opacity * parsed.alpha) });
}

/** The target's own user space is what `userSpaceOnUse` paint servers are resolved in. */
function defaultArea(root: SvgNode, target: SvgNode | undefined): BoxRect {
  const box = target ? localBox(target, root) : null;
  if (box && box.width > 0 && box.height > 0) return box;
  const metrics = getCanvasMetrics(root);
  return { x: metrics.viewBoxX, y: metrics.viewBoxY, width: metrics.viewBoxWidth, height: metrics.viewBoxHeight };
}

export function createMeshGradient(root: SvgNode, op: CreateMeshGradientOp, id: string, target?: SvgNode): SvgNode {
  const rows = count(op.rows, "rows"), cols = count(op.cols, "cols"), units = op.gradientUnits ?? "userSpaceOnUse";
  if (units !== "userSpaceOnUse" && units !== "objectBoundingBox") fail('gradientUnits must be "userSpaceOnUse" or "objectBoundingBox"');
  if (!Array.isArray(op.colors) || op.colors.length !== rows + 1 || op.colors.some((row) => !Array.isArray(row) || row.length !== cols + 1)) {
    fail(`colors must be a ${rows + 1} x ${cols + 1} grid ((rows+1) x (cols+1))`);
  }
  const styles = op.colors.map((row, r) => row.map((entry, c) => stopStyle(entry, `colors[${r}][${c}]`)));
  const area = units === "objectBoundingBox" ? { x: 0, y: 0, width: 1, height: 1 } : defaultArea(root, target);
  const x = coordinate(op.x ?? area.x, "x"), y = coordinate(op.y ?? area.y, "y");
  const width = size(op.width ?? area.width, "width"), height = size(op.height ?? area.height, "height");
  const dx = fmt(width / cols), dy = fmt(height / rows), minusDx = fmt(-width / cols), minusDy = fmt(-height / rows);
  // Sides run clockwise from the top; each stop colours the corner its side starts at.
  const sidePaths = [`l ${dx},0`, `l 0,${dy}`, `l ${minusDx},0`, `l 0,${minusDy}`];
  const meshRows = Array.from({ length: rows }, (_, r) => createElement("meshrow", {}, Array.from({ length: cols }, (_unused, c) => {
    const corners = [styles[r][c], styles[r][c + 1], styles[r + 1][c + 1], styles[r + 1][c]];
    // Edges shared with the patch above (side 0) or to the left (side 3) are not repeated.
    const sides = [0, 1, 2, 3].filter((side) => !(side === 0 && r > 0) && !(side === 3 && c > 0));
    return createElement("meshpatch", {}, sides.map((side) => createElement("stop", { path: sidePaths[side], style: corners[side] })));
  })));
  return createElement("meshgradient", { id, x: fmt(x), y: fmt(y), gradientUnits: units }, meshRows);
}
