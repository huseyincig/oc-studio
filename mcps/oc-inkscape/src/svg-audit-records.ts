/** Flatten a document into painted-shape records (paint order, inherited style, geometry) for the audit. */
import type { BoundingBox, BoxRect, Point } from "./types.js";
import { findById, getCanvasMetrics, getEffectiveStyle, type SvgNode } from "./svg-xml.js";
import { computePathBounds, computePointsBounds, tracePathSubpaths } from "./svg-path-bounds.js";
import { IDENTITY, applyMatrix, invertMatrix, multiplyMatrix, parseTransform, transformRect, type Matrix } from "./svg-matrix.js";
import { isGuideNode } from "./svg-guide.js";

export interface BoxRecord {
  node: SvgNode; id?: string; tag: string; box: BoxRect; localBox: BoxRect; fill: string; fillOpacity: number;
  stroke: string; strokeWidth: number; strokeOpacity: number; opacity: number; matrix: Matrix;
  fontFamily: string; fontSize: number; fontWeight: string; text: string; lines: string[]; order: number; hidden: boolean; background: boolean;
  /** Product of this element's and every ancestor's `opacity`. */
  effectiveOpacity: number;
  /** A clip-path or mask on the element or an ancestor. */
  clipped: boolean;
  /** Text laid out inside a `shape-inside` container. */
  flowed: boolean;
  fillRule: string;
  nonScalingStroke: boolean;
  /** `box` came from live geometry. */
  real: boolean;
  /** `localBox` is a character-count estimate (only meaningful for text). */
  estimated: boolean;
}
const MAX_PATH_POINTS = 512;
export const matrixScale = (matrix: Matrix): number => Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));
/** Downsample point runs to a shared cap, keeping every run's endpoints. */
export function capPoints(runs: Point[][]): { runs: Point[][]; capped: boolean } {
  const total = runs.reduce((sum, run) => sum + run.length, 0);
  if (total <= MAX_PATH_POINTS) return { runs, capped: false };
  const stride = Math.ceil(total / MAX_PATH_POINTS);
  return { runs: runs.slice(0, MAX_PATH_POINTS / 2).map((run) => run.filter((_, i) => i % stride === 0 || i === run.length - 1)), capped: true };
}
const SHAPE_TAGS = new Set(["rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "image", "use"]);
export function localName(name: string): string { return name.includes(":") ? name.split(":").pop() ?? name : name; }
function numAttr(node: SvgNode, key: string, fallback = 0): number { const n = Number.parseFloat(node.attrs[key] ?? ""); return Number.isFinite(n) ? n : fallback; }
function textContentOf(node: SvgNode): string { return node.type === "text" ? node.text : node.children.map(textContentOf).join(""); }
export function textLinesOf(node: SvgNode): string[] {
  const direct = node.children.filter((child) => child.type === "element" && ["tspan", "textpath"].includes(localName(child.name).toLowerCase()));
  return direct.length ? direct.map(textContentOf) : textContentOf(node).split("\n");
}
export function isBoldWeight(value: string | number | undefined): boolean {
  if (value === undefined) return false;
  if (typeof value === "number") return value >= 600;
  const normalized = String(value).trim().toLowerCase();
  return normalized === "bold" || normalized === "bolder" || (/^\d+(?:\.\d+)?$/.test(normalized) && Number(normalized) >= 600);
}
export function fallbackTextBox(node: SvgNode, fontSize: number, anchor: string): BoxRect | null {
  const lines = textLinesOf(node), text = lines.join("");
  if (!text && !lines.length) return null;
  const bold = isBoldWeight(getEffectiveStyle(node, "font-weight")), width = Math.max(1, ...lines.map((line) => line.length)) * fontSize * (bold ? 0.6 : 0.55);
  const height = fontSize * (1 + Math.max(0, lines.length - 1) * 1.2), x = numAttr(node, "x"), y = numAttr(node, "y");
  const left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  return { x: left, y: y - fontSize * 0.8, width, height };
}
export function fallbackShapeBox(tag: string, node: SvgNode): BoxRect | null {
  if (tag === "rect" || tag === "image") return { x: numAttr(node, "x"), y: numAttr(node, "y"), width: numAttr(node, "width"), height: numAttr(node, "height") };
  if (tag === "circle") { const r = numAttr(node, "r"), cx = numAttr(node, "cx"), cy = numAttr(node, "cy"); return { x: cx - r, y: cy - r, width: r * 2, height: r * 2 }; }
  if (tag === "ellipse") { const rx = numAttr(node, "rx"), ry = numAttr(node, "ry"), cx = numAttr(node, "cx"), cy = numAttr(node, "cy"); return { x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2 }; }
  if (tag === "line") { const x1 = numAttr(node, "x1"), y1 = numAttr(node, "y1"), x2 = numAttr(node, "x2"), y2 = numAttr(node, "y2"); return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }; }
  if (tag === "polyline" || tag === "polygon") return computePointsBounds(node.attrs.points ?? "");
  if (tag === "path") return computePathBounds(node.attrs.d ?? "");
  return null;
}
function parseOpacity(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : fallback;
}
interface InheritedStyle { fill?: string; fillOpacity: number; stroke: string; strokeWidth: number; strokeOpacity: number; opacity: number; fontFamily: string; fontSize: number; fontWeight: string; textAnchor: string; hidden: boolean; background: boolean; effectiveOpacity: number; clipped: boolean; fillRule: string; }
export function collectBoxRecords(root: SvgNode, boxMap: Map<string, BoundingBox>): BoxRecord[] {
  const records: BoxRecord[] = [], metrics = getCanvasMetrics(root);
  let order = 0;
  const visit = (node: SvgNode, parentMatrix: Matrix, inherited: InheritedStyle): void => {
    if (node.type !== "element") return;
    const tag = localName(node.name);
    if (tag === "defs" || isGuideNode(node)) return;
    order += 1;
    const own = (prop: string): string | undefined => getEffectiveStyle(node, prop);
    const display = (own("display") ?? "").toLowerCase(), visibility = (own("visibility") ?? "").toLowerCase();
    const hidden = inherited.hidden || display === "none" || visibility === "hidden";
    const fillRaw = own("fill"), fill = fillRaw && fillRaw !== "inherit" ? fillRaw : inherited.fill ?? "#000000";
    const fillOpacity = parseOpacity(own("fill-opacity"), inherited.fillOpacity);
    const strokeRaw = own("stroke"), stroke = strokeRaw && strokeRaw !== "inherit" ? strokeRaw : inherited.stroke;
    const strokeWidthParsed = Number.parseFloat(own("stroke-width") ?? "");
    const strokeWidth = Number.isFinite(strokeWidthParsed) ? strokeWidthParsed : inherited.strokeWidth;
    const strokeOpacity = parseOpacity(own("stroke-opacity"), inherited.strokeOpacity);
    const opacity = parseOpacity(own("opacity"), inherited.opacity);
    const effectiveOpacity = inherited.effectiveOpacity * parseOpacity(own("opacity"), 1);
    const clipped = inherited.clipped || [own("clip-path"), own("mask")].some((value) => value !== undefined && value !== "none");
    const familyRaw = own("font-family"), fontFamily = familyRaw && familyRaw !== "inherit" ? familyRaw : inherited.fontFamily;
    const weightRaw = own("font-weight"), fontWeight = weightRaw && weightRaw !== "inherit" ? weightRaw : inherited.fontWeight;
    const fontSize = Number.parseFloat(own("font-size") ?? "") || inherited.fontSize;
    const anchorRaw = own("text-anchor"), textAnchor = anchorRaw && anchorRaw !== "inherit" ? anchorRaw : inherited.textAnchor;
    const background = inherited.background || (tag === "g" && (node.attrs["inkscape:label"] === "01-background" || node.attrs.id === "layer-01-background" || node.attrs.id === "01-background"));
    const matrix = multiplyMatrix(parentMatrix, parseTransform(node.attrs.transform));
    const ruleRaw = own("fill-rule"), fillRule = ruleRaw && ruleRaw !== "inherit" ? ruleRaw : inherited.fillRule;
    if (SHAPE_TAGS.has(tag)) {
      const id = node.attrs.id || undefined;
      const flow = tag === "text" ? getEffectiveStyle(node, "shape-inside")?.match(/#([^)'"\s]+)/)?.[1] : undefined;
      const container = flow ? findById(root, flow) : null, flowed = container ? fallbackShapeBox(localName(container.name), container) : null;
      let base = flowed ? transformRect(flowed, parseTransform(container!.attrs.transform)) : tag === "text" ? fallbackTextBox(node, fontSize, textAnchor) : fallbackShapeBox(tag, node);
      if (tag === "use") {
        const ref = (node.attrs.href ?? node.attrs["xlink:href"] ?? "").replace(/^#/, ""), source = ref ? findById(root, ref) : null;
        const sourceBox = source && localName(source.name) === "image" ? fallbackShapeBox("image", source) : null;
        if (sourceBox) base = { ...sourceBox, x: sourceBox.x + numAttr(node, "x"), y: sourceBox.y + numAttr(node, "y") };
      }
      // An image without explicit size covers an unknown area: assume the whole canvas so it is never ignored.
      if (tag === "image" && base && !(base.width > 0 && base.height > 0)) base = { x: metrics.viewBoxX, y: metrics.viewBoxY, width: metrics.width, height: metrics.height };
      const transformed = base ? transformRect(base, matrix) : null, real = id ? boxMap.get(id) : undefined, box = real ? real.user : transformed;
      if (box) {
        const lines = tag === "text" ? textLinesOf(node) : [];
        let localBox = base ?? box, estimated = true;
        // An axis-aligned transform maps the measured box back exactly; a rotated one would inflate it.
        const axisAligned = (Math.abs(matrix.b) < 1e-9 && Math.abs(matrix.c) < 1e-9) || (Math.abs(matrix.a) < 1e-9 && Math.abs(matrix.d) < 1e-9);
        if (tag === "text" && real && axisAligned && matrixScale(matrix) > 0) { localBox = transformRect(real.user, invertMatrix(matrix)); estimated = false; }
        records.push({ node, id, tag, box, localBox, fill, fillOpacity, stroke, strokeWidth, strokeOpacity, opacity, matrix: { ...matrix }, fontFamily, fontSize, fontWeight, text: lines.join("\n"), lines, order, hidden, background: background || id === "background-rect", effectiveOpacity, clipped, flowed: !!flowed, fillRule, nonScalingStroke: own("vector-effect") === "non-scaling-stroke", real: !!real, estimated });
      }
    }
    const next: InheritedStyle = { fill, fillOpacity, stroke, strokeWidth, strokeOpacity, opacity, fontFamily, fontSize, fontWeight, textAnchor, hidden, background, effectiveOpacity, clipped, fillRule };
    for (const child of node.children) visit(child, matrix, next);
  };
  visit(root, { ...IDENTITY }, { fill: undefined, fillOpacity: 1, stroke: "none", strokeWidth: 1, strokeOpacity: 1, opacity: 1, fontFamily: "sans-serif", fontSize: 16, fontWeight: "", textAnchor: "start", hidden: false, background: false, effectiveOpacity: 1, clipped: false, fillRule: "nonzero" });
  return records;
}
export function isPaintNone(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "none" || normalized === "transparent";
}
export interface LeaderSegment { a: Point; b: Point }
export function parsePointList(raw: string | undefined): Point[] {
  const numbers = (raw?.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g) ?? []).map(Number), points: Point[] = [];
  for (let index = 0; index + 1 < numbers.length; index += 2) points.push({ x: numbers[index], y: numbers[index + 1] });
  return points;
}
export interface LeaderGeometry { segments: LeaderSegment[]; ends: Point[]; closed: boolean; closedFilled: boolean; capped: boolean }
/** Root-space stroke segments and endpoints for a line/polyline/path record (empty for other shapes). */
export function leaderSegments(record: BoxRecord): LeaderGeometry {
  let runs: Array<{ points: Point[]; closed: boolean }> = [];
  if (record.tag === "line") {
    runs = [{ points: [{ x: numAttr(record.node, "x1"), y: numAttr(record.node, "y1") }, { x: numAttr(record.node, "x2"), y: numAttr(record.node, "y2") }], closed: false }];
  } else if (record.tag === "polyline") runs = [{ points: parsePointList(record.node.attrs.points), closed: false }];
  else if (record.tag === "path") runs = tracePathSubpaths(record.node.attrs.d ?? "");
  const segments: LeaderSegment[] = [], ends: Point[] = [], limited = capPoints(runs.map((run) => run.points));
  for (const run of limited.runs) {
    const points = run.map((point) => applyMatrix(record.matrix, point));
    for (let index = 1; index < points.length; index += 1) segments.push({ a: points[index - 1], b: points[index] });
    if (points.length) ends.push(points[0], points[points.length - 1]);
  }
  const closed = runs.length > 0 && runs.every((run) => run.closed);
  return { segments, ends, closed, closedFilled: record.tag === "path" && closed && !isPaintNone(record.fill), capped: limited.capped };
}
