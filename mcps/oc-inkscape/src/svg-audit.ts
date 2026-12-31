/** Automated Art Director and multilingual design audit: structure, glyph coverage, German Komposita, safe zones, overlap, WCAG 2.1 contrast and summary. */
import type { AuditIssue, AuditReport, AuditSeverity, BoundingBox, BoxRect, CanvasPresetName, GlyphCheckResult, JsonObject, NamedGlyphSet } from "./types.js";
import { findById, getCanvasMetrics, getEffectiveStyle, isLayerNode, parseStyle, parseSvg, walkNodes, type SvgNode } from "./svg-xml.js";
import { getSafeZoneRect, resolveCanvasPreset } from "./svg-builders.js";
import { computePathBounds, computePointsBounds, tracePathSubpaths } from "./svg-path-bounds.js";
import { computeContrastRatio, parseColor, type Rgba } from "./svg-color.js";
export { computeContrastRatio } from "./svg-color.js";
import { IDENTITY, applyMatrix, invertMatrix, multiplyMatrix, parseTransform, transformRect, type Matrix } from "./svg-matrix.js";
import { listPages } from "./svg-pages.js";
export { multiplyMatrix, parseTransform, transformRect } from "./svg-matrix.js";
export type AuditBoxesInput = Record<string, BoundingBox> | Map<string, BoundingBox> | Array<{ id: string } & BoundingBox>;
export interface AuditSvgOptions {
  svgXml: string; boxes?: AuditBoxesInput; preset?: CanvasPresetName | string;
  glyphSet?: NamedGlyphSet; checkGlyphs?: (family: string, text: string) => GlyphCheckResult | undefined;
  filePath?: string; safeMarginPx?: number;
}
export interface SummaryLayer { id: string; label: string; locked: boolean; hidden: boolean; childCount: number; }
export interface SummaryText { id?: string; text: string; fontFamily?: string; fontWeight?: string | number; fontSize?: number; fill?: string; x?: number; y?: number; }
export interface DocumentSummary {
  width: number; height: number; viewBox: string; layers: SummaryLayer[];
  elementCount: number; counts: Record<string, number>; elementCounts: Record<string, number>;
  palette: string[]; paletteColors: string[]; fonts: string[]; fontFamilies: string[];
  texts: SummaryText[]; textEntries: SummaryText[];
}
interface BoxRecord {
  node: SvgNode; id?: string; tag: string; box: BoxRect; localBox: BoxRect; fill: string; fillOpacity: number;
  stroke: string; strokeWidth: number; strokeOpacity: number; opacity: number; matrix: Matrix;
  fontFamily: string; fontSize: number; fontWeight: string; text: string; lines: string[]; order: number; hidden: boolean; background: boolean;
}
const MAX_PAIR_CHECKS = 20_000;
const SPECIAL_CHARS = "äöüÄÖÜßẞ„“”€–\u00a0ğşıİçĞŞÇéèêëàâåñøæœžščłÉÈÊËÀÂÅÑØÆŒŽŠČŁ";
const SHAPE_TAGS = new Set(["rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "image", "use"]);
const EMPTY_TAGS = new Set(["defs", "title", "desc", "metadata", "namedview", "page", "guide"]);
const GENERIC_FONT_FAMILIES = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "emoji", "math", "fangsong", "inherit", "initial", "unset", "none"]);
function localName(name: string): string { return name.includes(":") ? name.split(":").pop() ?? name : name; }
function clampByte(value: number): number { return Math.max(0, Math.min(255, Math.round(value))); }
function rgbToHex(color: { r: number; g: number; b: number }): string { return `#${[color.r, color.g, color.b].map((c) => clampByte(c).toString(16).padStart(2, "0")).join("")}`; }
function blend(fg: Rgba, bg: Rgba, alpha: number): Rgba {
  const a = Math.max(0, Math.min(1, alpha));
  return { r: clampByte(fg.r * a + bg.r * (1 - a)), g: clampByte(fg.g * a + bg.g * (1 - a)), b: clampByte(fg.b * a + bg.b * (1 - a)), a: 1 };
}
function resolvePaintColor(root: SvgNode, value: string | undefined): Rgba | null {
  const direct = parseColor(value);
  if (direct) return direct;
  if (!value) return null;
  const match = value.match(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/);
  if (!match) return null;
  const def = findById(root, match[1]);
  if (!def) return null;
  let found: Rgba | null = null;
  walkNodes(def, (node) => {
    if (found || node.type !== "element" || localName(node.name) !== "stop") return;
    found = resolvePaintColor(root, getEffectiveStyle(node, "stop-color"));
  });
  return found;
}
function normalizeBoxes(boxes: AuditBoxesInput | undefined): Map<string, BoundingBox> {
  const map = new Map<string, BoundingBox>();
  if (!boxes) return map;
  if (boxes instanceof Map) { for (const [id, box] of boxes) map.set(id, box); return map; }
  if (Array.isArray(boxes)) { for (const item of boxes) if (item.id && item.user) map.set(item.id, item); return map; }
  for (const [id, box] of Object.entries(boxes)) if (box && typeof box === "object" && "user" in box) map.set(id, box);
  return map;
}
function numAttr(node: SvgNode, key: string, fallback = 0): number { const n = Number.parseFloat(node.attrs[key] ?? ""); return Number.isFinite(n) ? n : fallback; }
function textContentOf(node: SvgNode): string { return node.type === "text" ? node.text : node.children.map(textContentOf).join(""); }
function textLinesOf(node: SvgNode): string[] {
  const direct = node.children.filter((child) => child.type === "element" && ["tspan", "textpath"].includes(localName(child.name).toLowerCase()));
  return direct.length ? direct.map(textContentOf) : textContentOf(node).split("\n");
}
function isBoldWeight(value: string | number | undefined): boolean {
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
interface InheritedStyle { fill?: string; fillOpacity: number; stroke: string; strokeWidth: number; strokeOpacity: number; opacity: number; fontFamily: string; fontSize: number; fontWeight: string; textAnchor: string; hidden: boolean; background: boolean; }
function collectBoxRecords(root: SvgNode, boxMap: Map<string, BoundingBox>): BoxRecord[] {
  const records: BoxRecord[] = [], metrics = getCanvasMetrics(root);
  let order = 0;
  const visit = (node: SvgNode, parentMatrix: Matrix, inherited: InheritedStyle): void => {
    if (node.type !== "element") return;
    const tag = localName(node.name);
    if (tag === "defs") return;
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
    const familyRaw = own("font-family"), fontFamily = familyRaw && familyRaw !== "inherit" ? familyRaw : inherited.fontFamily;
    const weightRaw = own("font-weight"), fontWeight = weightRaw && weightRaw !== "inherit" ? weightRaw : inherited.fontWeight;
    const fontSize = Number.parseFloat(own("font-size") ?? "") || inherited.fontSize;
    const anchorRaw = own("text-anchor"), textAnchor = anchorRaw && anchorRaw !== "inherit" ? anchorRaw : inherited.textAnchor;
    const background = inherited.background || (tag === "g" && (node.attrs["inkscape:label"] === "01-background" || node.attrs.id === "layer-01-background" || node.attrs.id === "01-background"));
    const matrix = multiplyMatrix(parentMatrix, parseTransform(node.attrs.transform));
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
        records.push({ node, id, tag, box, localBox: base ?? box, fill, fillOpacity, stroke, strokeWidth, strokeOpacity, opacity, matrix: { ...matrix }, fontFamily, fontSize, fontWeight, text: lines.join("\n"), lines, order, hidden, background: background || id === "background-rect" });
      }
    }
    const next: InheritedStyle = { fill, fillOpacity, stroke, strokeWidth, strokeOpacity, opacity, fontFamily, fontSize, fontWeight, textAnchor, hidden, background };
    for (const child of node.children) visit(child, matrix, next);
  };
  visit(root, { ...IDENTITY }, { fill: undefined, fillOpacity: 1, stroke: "none", strokeWidth: 1, strokeOpacity: 1, opacity: 1, fontFamily: "sans-serif", fontSize: 16, fontWeight: "", textAnchor: "start", hidden: false, background: false });
  return records;
}
function outside(inner: BoxRect, outer: BoxRect, tolerance: number): boolean {
  return inner.x < outer.x - tolerance || inner.y < outer.y - tolerance || inner.x + inner.width > outer.x + outer.width + tolerance || inner.y + inner.height > outer.y + outer.height + tolerance;
}
function intersection(a: BoxRect, b: BoxRect): BoxRect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}
function coversMost(shape: BoxRect, textBox: BoxRect): boolean {
  const cx = textBox.x + textBox.width / 2, cy = textBox.y + textBox.height / 2;
  if (cx >= shape.x && cx <= shape.x + shape.width && cy >= shape.y && cy <= shape.y + shape.height) return true;
  const overlap = intersection(shape, textBox);
  return !!overlap && overlap.width * overlap.height >= textBox.width * textBox.height * 0.5;
}
function isPaintNone(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "none" || normalized === "transparent";
}
interface LeaderSegment { a: { x: number; y: number }; b: { x: number; y: number } }
function parsePointList(raw: string | undefined): Array<{ x: number; y: number }> {
  const numbers = (raw?.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g) ?? []).map(Number), points: Array<{ x: number; y: number }> = [];
  for (let index = 0; index + 1 < numbers.length; index += 2) points.push({ x: numbers[index], y: numbers[index + 1] });
  return points;
}
/** Root-space stroke segments for a line/polyline/path record (empty for other shapes). */
function leaderSegments(record: BoxRecord): { segments: LeaderSegment[]; closedFilled: boolean } {
  const toSegment = (a: { x: number; y: number }, b: { x: number; y: number }): LeaderSegment => ({
    a: applyMatrix(record.matrix, a), b: applyMatrix(record.matrix, b),
  });
  if (record.tag === "line") {
    const a = { x: numAttr(record.node, "x1"), y: numAttr(record.node, "y1") }, b = { x: numAttr(record.node, "x2"), y: numAttr(record.node, "y2") };
    return { segments: [toSegment(a, b)], closedFilled: false };
  }
  if (record.tag === "polyline") {
    const points = parsePointList(record.node.attrs.points), segments: LeaderSegment[] = [];
    for (let index = 1; index < points.length; index += 1) segments.push(toSegment(points[index - 1], points[index]));
    return { segments, closedFilled: false };
  }
  if (record.tag === "path") {
    const subpaths = tracePathSubpaths(record.node.attrs.d ?? ""), segments: LeaderSegment[] = [];
    for (const subpath of subpaths) {
      for (let index = 1; index < subpath.points.length; index += 1) segments.push(toSegment(subpath.points[index - 1], subpath.points[index]));
    }
    const closedFilled = !isPaintNone(record.fill) && subpaths.length > 0 && subpaths.every((subpath) => subpath.closed);
    return { segments, closedFilled };
  }
  return { segments: [], closedFilled: false };
}
/** Liang-Barsky segment/rect intersection, boundaries included. */
function segmentIntersectsRect(a: { x: number; y: number }, b: { x: number; y: number }, rect: BoxRect): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  const clips: Array<[number, number]> = [[-dx, a.x - rect.x], [dx, rect.x + rect.width - a.x], [-dy, a.y - rect.y], [dy, rect.y + rect.height - a.y]];
  for (const [p, q] of clips) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}
function cleanFamily(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const first = value.split(",")[0].trim().replace(/^['"]|['"]$/g, "");
  return first || undefined;
}
function firstFamilyAll(value: string | undefined): string[] { return value ? value.split(",").map((part) => part.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean) : []; }
function countIssues(issues: AuditIssue[]): AuditReport["summary"] {
  const summary = { errors: 0, warnings: 0, info: 0 };
  for (const issue of issues) { if (issue.severity === "error") summary.errors += 1; else if (issue.severity === "warning") summary.warnings += 1; else summary.info += 1; }
  return summary;
}
function buildReport(issues: AuditIssue[], extra: Omit<AuditReport, "issues" | "summary" | "passed" | "score">): AuditReport {
  const summary = countIssues(issues), score = Math.max(0, 100 - summary.errors * 25 - summary.warnings * 8 - summary.info * 2);
  return { ...extra, passed: summary.errors === 0, score, issues, summary };
}
const PAINTABLE_TAGS = new Set(["path", "rect", "circle", "ellipse", "polygon", "polyline"]);
const UNRENDERED_TAGS = new Set(["defs", "symbol", "clipPath", "mask", "pattern", "marker"]);
/** Visible shapes whose inherited paint yields neither a fill nor a stroke. */
function findUnpaintedShapes(root: SvgNode): SvgNode[] {
  const found: SvgNode[] = [];
  const visit = (node: SvgNode, inherited: Record<string, string>): void => {
    const tag = localName(node.name);
    if (node.type !== "element" || UNRENDERED_TAGS.has(tag) || getEffectiveStyle(node, "display") === "none") return;
    const paint = { ...inherited };
    for (const prop of Object.keys(paint)) {
      const value = getEffectiveStyle(node, prop)?.trim().toLowerCase();
      if (value && value !== "inherit") paint[prop] = value;
    }
    const unpainted = (value: string): boolean => value === "none" || value === "transparent";
    const noStroke = unpainted(paint.stroke) || Number.parseFloat(paint["stroke-width"]) === 0;
    if (PAINTABLE_TAGS.has(tag) && paint.visibility !== "hidden" && unpainted(paint.fill) && noStroke) found.push(node);
    for (const child of node.children) visit(child, paint);
  };
  visit(root, { fill: "#000000", stroke: "none", "stroke-width": "1", visibility: "visible" });
  return found;
}
/** Constructs that Inkscape 1.4 silently hides or clips. */
function findInkscapeGotchas(root: SvgNode): Array<{ code: string; message: string; id?: string }> {
  const found: Array<{ code: string; message: string; id?: string }> = [];
  walkNodes(root, (node) => {
    if (node.type !== "element") return;
    const tag = localName(node.name), id = node.attrs.id;
    if (tag === "feDropShadow") found.push({ code: "fe_drop_shadow", id: id ?? node.parent?.attrs.id, message: "<feDropShadow> is silently hidden in Inkscape 1.4 previews; use a feGaussianBlur + feOffset + feFlood + feMerge chain (create_filter drop_shadow)" });
    if (tag === "filter" && ["x", "y", "width", "height"].some((key) => node.attrs[key] !== undefined) && node.attrs["inkscape:auto-region"] !== "false") found.push({ code: "filter_auto_region", id, message: "<filter> has custom bounds without inkscape:auto-region=\"false\"; an Inkscape 1.4 GUI re-save may silently clip the effect" });
    if (node.attrs.filter?.trim() === "") found.push({ code: "empty_filter_attr", id, message: `Element <${tag}> has filter="" and is silently hidden in Inkscape 1.4; remove the attribute` });
  });
  return found;
}
/** True when the paint comes from pixels (image, image use or image pattern), so no single color describes it. */
function isRasterPaint(root: SvgNode, node: SvgNode, fill: string, seen = new Set<SvgNode>()): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (localName(node.name) === "image") return true;
  const tag = localName(node.name), refs: string[] = [];
  const href = node.attrs.href ?? node.attrs["xlink:href"];
  if ((tag === "use" || tag === "pattern") && href?.startsWith("#")) refs.push(href.slice(1));
  const paint = fill.match(/url\(\s*['"]?#([^)'"\s]+)/)?.[1];
  if (paint) refs.push(paint);
  if (refs.some((id) => { const target = findById(root, id); return target !== null && isRasterPaint(root, target, getEffectiveStyle(target, "fill") ?? "", seen); })) return true;
  if (tag !== "pattern" && tag !== "symbol" && tag !== "g") return false;
  return node.children.some((child) => child.type === "element" && isRasterPaint(root, child, getEffectiveStyle(child, "fill") ?? "", seen));
}
/** Audit an SVG document for structure, multilingual type, layout, contrast and missing fonts. */
export function auditSvgDocument(options: AuditSvgOptions): AuditReport {
  const issues: AuditIssue[] = [];
  const addIssue = (code: string, severity: AuditSeverity, message: string, elementId?: string, details?: JsonObject): void => {
    const issue: AuditIssue = { code, severity, message };
    if (elementId) issue.elementId = elementId;
    if (details) issue.details = details;
    issues.push(issue);
  };
  let root: SvgNode;
  try { root = parseSvg(options.svgXml); }
  catch (error) { addIssue("svg_parse_error", "error", `SVG could not be parsed: ${error instanceof Error ? error.message : String(error)}`); return buildReport(issues, options.filePath ? { filePath: options.filePath } : {}); }
  if (localName(root.name) !== "svg") addIssue("invalid_root", "error", `Root element must be <svg>, found <${root.name}>`);
  const metrics = getCanvasMetrics(root), canvas: BoxRect = { x: metrics.viewBoxX, y: metrics.viewBoxY, width: metrics.width, height: metrics.height };
  const rawViewBox = (root.attrs.viewBox ?? root.attrs.viewbox ?? "").trim(), viewBoxNumbers = rawViewBox.split(/[\s,]+/).filter(Boolean).map(Number);
  if (!rawViewBox) addIssue("missing_viewbox", "error", "Root <svg> is missing a viewBox attribute", root.attrs.id);
  else if (viewBoxNumbers.length !== 4 || !viewBoxNumbers.every(Number.isFinite) || viewBoxNumbers[2] <= 0 || viewBoxNumbers[3] <= 0) addIssue("invalid_viewbox", "error", `Invalid viewBox "${rawViewBox}": expected four finite numbers with positive size`, root.attrs.id);
  const idCounts = new Map<string, number>();
  walkNodes(root, (node) => { if (node.type === "element" && node.attrs.id) idCounts.set(node.attrs.id, (idCounts.get(node.attrs.id) ?? 0) + 1); });
  for (const [id, count] of idCounts) if (count > 1) addIssue("duplicate_id", "error", `Duplicate element ID "${id}" (${count} occurrences)`, id, { count });
  let drawableCount = 0;
  walkNodes(root, (node) => {
    if (node.type !== "element") return;
    const tag = localName(node.name);
    if (EMPTY_TAGS.has(tag) || node.attrs["inkscape:groupmode"] === "layer") return;
    SHAPE_TAGS.has(tag) && (drawableCount += 1);
  });
  if (drawableCount === 0) addIssue("empty_document", "error", "Document contains no drawable artwork or text");
  for (const node of findUnpaintedShapes(root)) addIssue("unpainted_shape", "warning", `Element <${localName(node.name)}> has neither fill nor stroke and renders invisibly`, node.attrs.id);
  for (const gotcha of findInkscapeGotchas(root)) addIssue(gotcha.code, "warning", gotcha.message, gotcha.id);
  const boxMap = normalizeBoxes(options.boxes), records = collectBoxRecords(root, boxMap), textRecords = records.filter((record) => record.tag === "text" && !record.hidden);
  const presetName = options.preset ? resolveCanvasPreset(options.preset)?.name ?? options.preset : undefined, safeBase = getSafeZoneRect(metrics.width, metrics.height, presetName);
  const safe: BoxRect = options.safeMarginPx !== undefined
    ? { x: canvas.x + options.safeMarginPx, y: canvas.y + options.safeMarginPx, width: Math.max(0, canvas.width - options.safeMarginPx * 2), height: Math.max(0, canvas.height - options.safeMarginPx * 2) }
    : { x: canvas.x + safeBase.x, y: canvas.y + safeBase.y, width: safeBase.width, height: safeBase.height };
  const canvasArea = canvas.width * canvas.height;
  const pages: BoxRect[] = listPages(root);
  /** The page (or canvas) holding the box center, and that frame's safe zone. */
  const framesFor = (box: BoxRect): { page: BoxRect; safe: BoxRect } => {
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const index = pages.findIndex((page) => cx >= page.x && cx <= page.x + page.width && cy >= page.y && cy <= page.y + page.height);
    if (index <= 0) return { page: canvas, safe };
    const page = pages[index], zone = options.safeMarginPx !== undefined
      ? { x: options.safeMarginPx, y: options.safeMarginPx, width: Math.max(0, page.width - options.safeMarginPx * 2), height: Math.max(0, page.height - options.safeMarginPx * 2) }
      : getSafeZoneRect(page.width, page.height, presetName);
    return { page, safe: { ...zone, x: page.x + zone.x, y: page.y + zone.y } };
  };
  for (const record of textRecords) {
    const family = cleanFamily(record.fontFamily) ?? "sans-serif";
    if (options.checkGlyphs) {
      const result = options.checkGlyphs(family, record.text);
      if (!result) {
        if (!GENERIC_FONT_FAMILIES.has(family.toLowerCase())) addIssue("missing_font", "error", `Font "${family}" is not installed or could not be found for glyph coverage checking`, record.id, { fontFamily: family, ...(options.glyphSet ? { glyphSet: options.glyphSet } : {}) });
      } else if (!result.complete || !result.ok || result.missing.length > 0) {
        const missingSpecial = result.missing.filter((char) => SPECIAL_CHARS.includes(char));
        const hasUpperEszett = result.missingCodePoints.includes(0x1e9e) || result.missing.includes("\u1e9e") || result.missing.includes("ẞ");
        const highlight = hasUpperEszett ? " Missing uppercase Eszett (ẞ, U+1E9E): use a covered display font or the documented SS fallback." : "";
        const details: JsonObject = { fontFamily: family, missing: result.missing, missingCodePoints: result.missingCodePoints, missingSpecial, coverage: result.coverage, fontPath: result.fontPath };
        if (options.glyphSet) details.glyphSet = options.glyphSet;
        addIssue("missing_glyphs", "error", `Font "${family}" lacks ${result.missing.length} required glyph(s) in "${record.text.slice(0, 40)}": ${result.missing.join(" ")}.${highlight}`, record.id, details);
      }
    }
    const words = record.text.match(/[\p{L}][\p{L}\-\u00ad]{17,}/gu) ?? [];
    for (const word of words) {
      const length = word.replace(/[-\u00ad]/g, "").length;
      if (length < 18) continue;
      const narrow = ["ig_story_9x16", "ig_post_4x5", "ig_square_1x1"].includes(presetName ?? "") || metrics.width <= 1080, overflow = outside(record.box, canvas, 1);
      (narrow || overflow) && addIssue("long_compound_word", "warning", `Long compound word "${word}" (${length} characters) risks clipping on narrow canvases; hyphenate at semantic boundaries or reduce size`, record.id, { word, length, narrow, overflow });
    }
  }
  const fullBleed = (box: BoxRect): boolean => canvasArea > 0 && box.width * box.height >= canvasArea * 0.85;
  for (const record of records) {
    if (record.hidden) continue;
    const frame = framesFor(record.box);
    if (record.tag === "text") {
      if (outside(record.box, frame.page, 0.5)) addIssue("text_overflow", "error", `Text "${record.text.slice(0, 40)}" overflows the canvas bounds`, record.id, { box: record.box, canvas: frame.page });
    } else if (!record.background && !fullBleed(record.box) && outside(record.box, frame.page, 1)) addIssue("element_out_of_bounds", "warning", `Element <${record.tag}> extends beyond the canvas bounds`, record.id, { box: record.box, canvas: frame.page });
    if (!record.background && !fullBleed(record.box) && outside(record.box, frame.safe, 1)) addIssue("safe_zone_violation", "warning", `${record.tag === "text" ? "Text" : "Element"} <${record.tag}> enters the protected safe zone`, record.id, { box: record.box, safeZone: frame.safe, type: record.tag });
  }
  let pairChecks = 0, pairBudgetReported = false;
  const takePair = (): boolean => {
    if (pairChecks >= MAX_PAIR_CHECKS) {
      if (!pairBudgetReported) { pairBudgetReported = true; addIssue("audit_pair_budget_reached", "info", `Pairwise audit comparisons capped at ${MAX_PAIR_CHECKS} pairs; remaining comparisons skipped`); }
      return false;
    }
    pairChecks += 1;
    return true;
  };
  overlap: for (let i = 0; i < textRecords.length; i++) for (let j = i + 1; j < textRecords.length; j++) {
    if (!takePair()) break overlap;
    const a = textRecords[i], b = textRecords[j], overlapBox = intersection(a.box, b.box);
    if (!overlapBox) continue;
    const overlapArea = overlapBox.width * overlapBox.height, minArea = Math.min(a.box.width * a.box.height, b.box.width * b.box.height);
    if (overlapArea > Math.max(4, minArea * 0.02)) addIssue("text_overlap", "warning", `Text "${a.text.slice(0, 24)}" overlaps text "${b.text.slice(0, 24)}"`, a.id ?? b.id, { pair: [a.id ?? null, b.id ?? null], overlap: { x: overlapBox.x, y: overlapBox.y, width: overlapBox.width, height: overlapBox.height }, overlapArea });
  }
  const leaderShapes = records.flatMap((record) => {
    if (record.hidden || record.background || !(record.tag === "line" || record.tag === "polyline" || record.tag === "path")) return [];
    if (isPaintNone(record.stroke) || !(record.strokeWidth > 0) || record.opacity === 0 || record.strokeOpacity === 0) return [];
    const { segments, closedFilled } = leaderSegments(record);
    return segments.length ? [{ record, segments, closedFilled }] : [];
  });
  leader: for (const text of textRecords) {
    // Rotated/skewed text (e.g. a slanted dimension label) must be tested in text-local
    // coordinates: its root-space AABB would falsely catch the very line the label sits beside.
    const rotated = Math.abs(text.matrix.b) > 1e-9 || Math.abs(text.matrix.c) > 1e-9;
    let inverse: Matrix | undefined;
    if (rotated) { try { inverse = invertMatrix(text.matrix); } catch { inverse = undefined; } }
    for (const shape of leaderShapes) {
      if (!takePair()) break leader;
      const textArea = text.box.width * text.box.height, shapeArea = shape.record.box.width * shape.record.box.height;
      // Large filled card/background outlines are backdrops behind the text, not leaders crossing it.
      if (shape.closedFilled && shapeArea > textArea * 3) continue;
      const grow = Math.max(0, shape.record.strokeWidth) / 2;
      const target: BoxRect = { x: text.box.x - grow, y: text.box.y - grow, width: text.box.width + grow * 2, height: text.box.height + grow * 2 };
      const localTarget: BoxRect = { x: text.localBox.x - grow, y: text.localBox.y - grow, width: text.localBox.width + grow * 2, height: text.localBox.height + grow * 2 };
      const hit = shape.segments.some((segment) => inverse
        ? segmentIntersectsRect(applyMatrix(inverse, segment.a), applyMatrix(inverse, segment.b), localTarget)
        : segmentIntersectsRect(segment.a, segment.b, target));
      if (!hit) continue;
      const textName = text.id ?? `text "${text.text.slice(0, 24)}"`, shapeName = shape.record.id ?? `<${shape.record.tag}>`;
      addIssue("text_leader_overlap", "warning",
        `Leader/shape "${shapeName}" crosses text "${textName}" ("${text.text.slice(0, 24)}"); move the leader or the text so the stroke does not cross the text box`,
        text.id ?? shape.record.id,
        { pair: [text.id ?? null, shape.record.id ?? null], textId: text.id ?? null, leaderId: shape.record.id ?? null, shape: shape.record.tag, text: text.text.slice(0, 40) });
    }
  }
  const shapes = records.filter((record) => record.tag !== "text" && !record.hidden);
  contrast: for (const record of textRecords) {
    const fg = resolvePaintColor(root, record.fill);
    if (!fg) continue;
    let bgFound: Rgba | null = null, raster: string | null = null;
    for (const shape of shapes) {
      if (!takePair()) break contrast;
      if (shape.order >= record.order) continue;
      const pixels = isRasterPaint(root, shape.node, shape.fill);
      if (pixels && intersection(shape.box, record.box)) { raster = shape.id ?? shape.tag; continue; }
      if (!coversMost(shape.box, record.box)) continue;
      const color = resolvePaintColor(root, shape.fill);
      if (!color || color.a * shape.fillOpacity <= 0) continue;
      bgFound = blend(color, { r: 255, g: 255, b: 255, a: 1 }, color.a * shape.fillOpacity);
      if (color.a * shape.fillOpacity >= 0.99) raster = null;
    }
    if (raster !== null) {
      addIssue("unmeasurable_over_raster", "warning", `Contrast of text "${record.text.slice(0, 40)}" cannot be measured over raster artwork; inspect doc_render_preview or add an opaque backing plate`, record.id, { raster });
      continue;
    }
    const background = bgFound ?? { r: 255, g: 255, b: 255, a: 1 }, effectiveFg = blend(fg, background, fg.a * record.fillOpacity);
    const fgHex = rgbToHex(effectiveFg), bgHex = rgbToHex(background), ratio = computeContrastRatio(fgHex, bgHex);
    const large = (record.fontSize >= 24 && isBoldWeight(record.fontWeight)) || record.fontSize >= 32, required = large ? 3 : 4.5;
    if (ratio < required) addIssue("low_contrast", "warning", `Contrast ratio ${ratio.toFixed(2)}:1 is below WCAG 2.1 minimum ${required}:1 for ${large ? "large" : "normal"} text (${record.fontSize}px)`, record.id, { foreground: fgHex, background: bgHex, ratio, required, fontSize: record.fontSize, largeText: large });
  }
  return buildReport(issues, { ...(options.filePath ? { filePath: options.filePath } : {}), width: metrics.width, height: metrics.height });
}
/** Extract layers, counts, palette, declared fonts and text entries for `doc_inspect`. */
export function extractDocumentSummary(svgXml: string): DocumentSummary {
  const root = parseSvg(svgXml), metrics = getCanvasMetrics(root);
  const counts: Record<string, number> = {}, layers: SummaryLayer[] = [], palette: string[] = [], fonts: string[] = [], texts: SummaryText[] = [];
  const paletteSet = new Set<string>(), fontSet = new Set<string>();
  let elementCount = 0, first = true;
  const addColor = (value: string | undefined): void => {
    const parsed = parseColor(value);
    if (!parsed) return;
    const hex = rgbToHex(parsed);
    if (!paletteSet.has(hex)) { paletteSet.add(hex); palette.push(hex); }
  };
  const visit = (node: SvgNode, inherited: { fontFamily?: string; fontSize: number; fontWeight?: string; fill?: string; inDefs: boolean }): void => {
    if (node.type !== "element") return;
    const tag = localName(node.name), inDefs = inherited.inDefs || tag === "defs", isMeta = EMPTY_TAGS.has(tag);
    if (!first && !inDefs && !isMeta) { elementCount += 1; counts[tag] = (counts[tag] ?? 0) + 1; }
    const ownStyle = node.attrs.style ? parseStyle(node.attrs.style) : {};
    for (const key of ["fill", "stroke", "stop-color", "flood-color", "color"]) {
      if (node.attrs[key]) addColor(node.attrs[key]);
      if (ownStyle[key]) addColor(ownStyle[key]);
    }
    const familyRaw = ownStyle["font-family"] ?? node.attrs["font-family"];
    if (familyRaw) for (const family of firstFamilyAll(familyRaw)) if (!fontSet.has(family)) { fontSet.add(family); fonts.push(family); }
    const family = familyRaw ?? inherited.fontFamily, weightRaw = ownStyle["font-weight"] ?? node.attrs["font-weight"], fontWeight = weightRaw ?? inherited.fontWeight;
    const sizeRaw = ownStyle["font-size"] ?? node.attrs["font-size"], parsedSize = Number.parseFloat(sizeRaw ?? ""), fontSize = Number.isFinite(parsedSize) ? parsedSize : inherited.fontSize;
    const fill = ownStyle.fill ?? node.attrs.fill ?? inherited.fill;
    if (!inDefs && isLayerNode(node)) {
      const display = (ownStyle.display ?? node.attrs.display ?? "").toLowerCase(), visibility = (ownStyle.visibility ?? node.attrs.visibility ?? "").toLowerCase();
      layers.push({
        id: node.attrs.id ?? "", label: node.attrs["inkscape:label"] ?? node.attrs.label ?? node.attrs.id ?? "",
        locked: node.attrs["sodipodi:insensitive"] === "true", hidden: display === "none" || visibility === "hidden",
        childCount: node.children.filter((child) => child.type === "element").length,
      });
    }
    if (!inDefs && tag === "text") {
      const x = Number.parseFloat(node.attrs.x ?? ""), y = Number.parseFloat(node.attrs.y ?? ""), entry: SummaryText = { text: textLinesOf(node).join("\n"), fontSize };
      if (node.attrs.id) entry.id = node.attrs.id;
      const familyName = cleanFamily(familyRaw ?? inherited.fontFamily);
      if (familyName) entry.fontFamily = familyName;
      if (fontWeight) entry.fontWeight = fontWeight;
      if (fill) entry.fill = fill;
      if (Number.isFinite(x)) entry.x = x;
      if (Number.isFinite(y)) entry.y = y;
      texts.push(entry);
    }
    const next = { fontFamily: family, fontSize, fontWeight, fill, inDefs };
    first = false;
    for (const child of node.children) visit(child, next);
  };
  visit(root, { fontSize: 16, inDefs: false });
  return {
    width: metrics.width, height: metrics.height, viewBox: metrics.viewBox, layers, elementCount, counts, elementCounts: counts,
    palette, paletteColors: palette, fonts, fontFamilies: fonts, texts, textEntries: texts,
  };
}
