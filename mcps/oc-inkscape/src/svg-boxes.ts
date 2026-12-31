/** Root-space element bounds: analytical estimates, preferring live Inkscape geometry when available. */
import type { BoundingBox, BoxRect, InkscapeBinary } from "./types.js";
import { queryAllGeometry, type InkscapeRunOptions } from "./inkscape-runner.js";
import { ancestorMatrix, IDENTITY, multiplyMatrix, parseTransform, transformRect, unionBoxes, type Matrix } from "./svg-matrix.js";
import { computePathBounds, computePointsBounds } from "./svg-path-bounds.js";
import { findById, getEffectiveStyle, parseSvg, type SvgNode } from "./svg-xml.js";

const UNRENDERED = new Set(["defs", "symbol", "clippath", "mask", "pattern", "marker", "title", "desc", "metadata", "namedview", "style"]);
const localName = (name: string): string => (name.split(":").pop() ?? name).toLowerCase();
const textContentOf = (node: SvgNode): string => node.type === "text" ? node.text : node.children.map(textContentOf).join("");
const num = (node: SvgNode, key: string): number => { const parsed = Number.parseFloat(node.attrs[key] ?? ""); return Number.isFinite(parsed) ? parsed : 0; };

export function localBox(node: SvgNode, root: SvgNode): BoxRect | null {
  const tag = localName(node.name);
  if (tag === "rect" || tag === "image") return { x: num(node, "x"), y: num(node, "y"), width: num(node, "width"), height: num(node, "height") };
  if (tag === "circle") { const r = num(node, "r"); return { x: num(node, "cx") - r, y: num(node, "cy") - r, width: r * 2, height: r * 2 }; }
  if (tag === "ellipse") { const rx = num(node, "rx") || num(node, "r"), ry = num(node, "ry") || num(node, "r"); return { x: num(node, "cx") - rx, y: num(node, "cy") - ry, width: rx * 2, height: ry * 2 }; }
  if (tag === "line") { const x1 = num(node, "x1"), y1 = num(node, "y1"), x2 = num(node, "x2"), y2 = num(node, "y2"); return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }; }
  if (tag === "polyline" || tag === "polygon") return computePointsBounds(node.attrs.points ?? "");
  if (tag === "path") return computePathBounds(node.attrs.d ?? "");
  if (tag !== "text") return null;
  const shape = getEffectiveStyle(node, "shape-inside")?.match(/#([^)'"\s]+)/)?.[1];
  const container = shape ? findById(root, shape) : null;
  if (container && localName(container.name) !== "text") {
    const box = localBox(container, root);
    return box ? transformRect(box, parseTransform(container.attrs.transform)) : null;
  }
  const lines = textContentOf(node).split("\n"), size = Number.parseFloat(getEffectiveStyle(node, "font-size") ?? "") || 16;
  const width = Math.max(1, ...lines.map((line) => line.length)) * size * 0.55, height = size * (1 + Math.max(0, lines.length - 1) * 1.2);
  const anchor = (getEffectiveStyle(node, "text-anchor") ?? "start").toLowerCase(), x = num(node, "x"), y = num(node, "y");
  return { x: anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x, y: y - size * 0.8, width, height };
}

function collect(node: SvgNode, root: SvgNode, parent: Matrix, out: Record<string, BoundingBox>): BoxRect | null {
  if (node.type !== "element" || UNRENDERED.has(localName(node.name))) return null;
  const matrix = multiplyMatrix(parent, parseTransform(node.attrs.transform)), own = localBox(node, root);
  const children = node.children.map((child) => collect(child, root, matrix, out)).filter((box): box is BoxRect => box !== null);
  const box = own ? transformRect(own, matrix) : unionBoxes(children);
  if (box && node.attrs.id) out[node.attrs.id] = { px: { ...box }, user: box };
  return box;
}

/** Root-space bounds of one rendered node (groups are the union of their children). */
export function nodeRootBox(root: SvgNode, node: SvgNode): BoxRect | null { return collect(node, root, ancestorMatrix(node), {}); }

export function analyticalBoxes(svgXml: string): Record<string, BoundingBox> {
  const root = parseSvg(svgXml), result: Record<string, BoundingBox> = {};
  collect(root, root, IDENTITY, result);
  return result;
}

export async function loadBoxes(
  binary: InkscapeBinary | null, svgPath: string, svgXml: string, viewBox: string, options: InkscapeRunOptions,
): Promise<{ boxes: Record<string, BoundingBox>; source: "inkscape" | "analytical" }> {
  const analytical = analyticalBoxes(svgXml);
  if (binary) {
    try {
      const live = await queryAllGeometry(binary, svgPath, viewBox, options);
      if (Object.keys(live).length > 0) return { boxes: { ...analytical, ...live }, source: "inkscape" };
    } catch { /* fall back cleanly to analytical boxes */ }
  }
  return { boxes: analytical, source: "analytical" };
}

export interface Measurement {
  from: string; to: string; dx: number; dy: number; centerDistance: number; angleDeg: number;
  horizontalGap: number; verticalGap: number; edgeDistance: number; boxes: { from: BoxRect; to: BoxRect };
}
/** Center vector/angle (screen degrees, clockwise from +x) and bounding-box gaps; negative gaps mean overlap. */
export function measureBoxes(from: string, a: BoxRect, to: string, b: BoxRect): Measurement {
  const round = (value: number): number => Math.round(value * 1000) / 1000 || 0;
  const dx = b.x + b.width / 2 - (a.x + a.width / 2), dy = b.y + b.height / 2 - (a.y + a.height / 2);
  const horizontal = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width), vertical = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
  return {
    from, to, dx: round(dx), dy: round(dy), centerDistance: round(Math.hypot(dx, dy)), angleDeg: round((Math.atan2(dy, dx) * 180) / Math.PI),
    horizontalGap: round(horizontal), verticalGap: round(vertical), edgeDistance: round(Math.hypot(Math.max(0, horizontal), Math.max(0, vertical))), boxes: { from: a, to: b },
  };
}
