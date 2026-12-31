/** Automated Art Director and multilingual design audit: structure, glyph coverage, German Komposita, safe zones, overlap, WCAG 2.1 contrast and summary. */
import type { AuditIssue, AuditReport, AuditSeverity, BoundingBox, BoxRect, CanvasPresetName, GlyphCheckResult, JsonObject, NamedGlyphSet } from "./types.js";
import { findById, getCanvasMetrics, getEffectiveStyle, isLayerNode, parseStyle, parseSvg, walkNodes, type SvgNode } from "./svg-xml.js";
import { getSafeZoneRect, resolveCanvasPreset } from "./svg-builders.js";
import { computeContrastRatio, parseColor, type Rgba } from "./svg-color.js";
export { computeContrastRatio } from "./svg-color.js";
import { listPages } from "./svg-pages.js";
import { collectBoxRecords, isBoldWeight, localName, textLinesOf, type BoxRecord } from "./svg-audit-records.js";
import { CROSSING_SEGMENT_BUDGET, auditLeaderCrossings, auditTextContainers, auditTextLeaders, collectLeaders, coversMost, intersection, type LayoutAuditContext, type WorkBudget } from "./svg-audit-layout.js";
export { fallbackShapeBox, fallbackTextBox } from "./svg-audit-records.js";
export { multiplyMatrix, parseTransform, transformRect } from "./svg-matrix.js";
export type AuditBoxesInput = Record<string, BoundingBox> | Map<string, BoundingBox> | Array<{ id: string } & BoundingBox>;
export interface AuditSvgOptions {
  svgXml: string; boxes?: AuditBoxesInput; preset?: CanvasPresetName | string;
  glyphSet?: NamedGlyphSet; checkGlyphs?: (family: string, text: string) => GlyphCheckResult | undefined;
  filePath?: string; safeMarginPx?: number;
  /** Report blocking layout findings as warnings when the text has no live geometry in `boxes`. */
  downgradeEstimated?: boolean;
  /** Restrict element findings to one subtree and/or the elements intersecting an area (user units). */
  scope?: { subtreeId?: string; area?: BoxRect };
}
export interface SummaryLayer { id: string; label: string; locked: boolean; hidden: boolean; childCount: number; }
export interface SummaryText { id?: string; text: string; fontFamily?: string; fontWeight?: string | number; fontSize?: number; fill?: string; x?: number; y?: number; }
export interface DocumentSummary {
  width: number; height: number; viewBox: string; layers: SummaryLayer[];
  elementCount: number; counts: Record<string, number>; elementCounts: Record<string, number>;
  palette: string[]; paletteColors: string[]; fonts: string[]; fontFamilies: string[];
  texts: SummaryText[]; textEntries: SummaryText[];
}
const MAX_PAIR_CHECKS = 20_000, LEADER_WORK_BUDGET = 2_000_000, CONTAINER_WORK_BUDGET = 1_000_000;
const SPECIAL_CHARS = "äöüÄÖÜßẞ„“”€–\u00a0ğşıİçĞŞÇéèêëàâåñøæœžščłÉÈÊËÀÂÅÑØÆŒŽŠČŁ";
const SHAPE_TAGS = new Set(["rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "image", "use"]);
const EMPTY_TAGS = new Set(["defs", "title", "desc", "metadata", "namedview", "page", "guide"]);
const GENERIC_FONT_FAMILIES = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "emoji", "math", "fangsong", "inherit", "initial", "unset", "none"]);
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
function outside(inner: BoxRect, outer: BoxRect, tolerance: number): boolean {
  return inner.x < outer.x - tolerance || inner.y < outer.y - tolerance || inner.x + inner.width > outer.x + outer.width + tolerance || inner.y + inner.height > outer.y + outer.height + tolerance;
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
function buildReport(issues: AuditIssue[], extra: Omit<AuditReport, "issues" | "summary" | "passed" | "score" | "complete">, complete = true): AuditReport {
  const summary = countIssues(issues), score = Math.max(0, 100 - summary.errors * 25 - summary.warnings * 8 - summary.info * 2);
  return { ...extra, passed: summary.errors === 0, complete, score, issues, summary };
}
/** Elements inside the requested scope, plus their ancestors' ids for element-addressed findings. */
function scopeFilter(root: SvgNode, records: BoxRecord[], scope: NonNullable<AuditSvgOptions["scope"]>): { records: BoxRecord[]; ids: Set<string> } {
  const subtree = scope.subtreeId ? findById(root, scope.subtreeId) : null;
  const inSubtree = (node: SvgNode): boolean => {
    for (let current: SvgNode | null = node; current; current = current.parent) if (current === subtree) return true;
    return false;
  };
  // Inclusive, and padded by the stroke: a vertical or horizontal leader has a zero-size box.
  const touches = (area: BoxRect, record: BoxRecord): boolean => {
    const pad = Math.max(0.01, record.stroke === "none" ? 0 : record.strokeWidth / 2);
    return intersection(area, { x: record.box.x - pad, y: record.box.y - pad, width: record.box.width + pad * 2, height: record.box.height + pad * 2 }) !== null;
  };
  const kept = records.filter((record) => (!subtree || inSubtree(record.node)) && (!scope.area || touches(scope.area, record)));
  const ids = new Set<string>();
  for (const record of kept) for (let node: SvgNode | null = record.node; node && node !== root; node = node.parent) if (node.attrs.id) ids.add(node.attrs.id);
  if (subtree) walkNodes(subtree, (node) => { if (node.attrs.id && !scope.area) ids.add(node.attrs.id); });
  return { records: kept, ids };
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
  const boxMap = normalizeBoxes(options.boxes), allRecords = collectBoxRecords(root, boxMap);
  const scoped = options.scope ? scopeFilter(root, allRecords, options.scope) : undefined, records = scoped?.records ?? allRecords, textRecords = records.filter((record) => record.tag === "text" && !record.hidden);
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
  let complete = true;
  /** One bounded budget per check, so advisory work can never starve a blocking check. */
  const createBudget = (check: string, limit: number): WorkBudget => {
    let used = 0, reported = false;
    const incomplete = (): void => {
      complete = false;
      if (!reported) { reported = true; addIssue("audit_pair_budget_reached", "warning", `The ${check} check hit its work budget; some comparisons were skipped or approximated`, undefined, { check }); }
    };
    return { incomplete, spend: (units = 1) => { if (used + units > limit) { incomplete(); return false; } used += units; return true; } };
  };
  // Blocking checks run first.
  const layout: LayoutAuditContext = { root, records, addIssue, downgradeEstimated: options.downgradeEstimated === true }, leaders = collectLeaders(records);
  auditTextLeaders(layout, textRecords, leaders, createBudget("text_leader_overlap", LEADER_WORK_BUDGET));
  auditTextContainers(layout, textRecords, createBudget("text_container_overflow", CONTAINER_WORK_BUDGET));
  const overlapBudget = createBudget("text_overlap", MAX_PAIR_CHECKS);
  overlap: for (let i = 0; i < textRecords.length; i++) for (let j = i + 1; j < textRecords.length; j++) {
    if (!overlapBudget.spend()) break overlap;
    const a = textRecords[i], b = textRecords[j], overlapBox = intersection(a.box, b.box);
    if (!overlapBox) continue;
    const overlapArea = overlapBox.width * overlapBox.height, minArea = Math.min(a.box.width * a.box.height, b.box.width * b.box.height);
    if (overlapArea > Math.max(4, minArea * 0.02)) addIssue("text_overlap", "warning", `Text "${a.text.slice(0, 24)}" overlaps text "${b.text.slice(0, 24)}"`, a.id ?? b.id, { pair: [a.id ?? null, b.id ?? null], overlap: { x: overlapBox.x, y: overlapBox.y, width: overlapBox.width, height: overlapBox.height }, overlapArea });
  }
  const contrastBudget = createBudget("low_contrast", MAX_PAIR_CHECKS);
  const shapes = records.filter((record) => record.tag !== "text" && !record.hidden);
  contrast: for (const record of textRecords) {
    const fg = resolvePaintColor(root, record.fill);
    if (!fg) continue;
    let bgFound: Rgba | null = null, raster: string | null = null;
    for (const shape of shapes) {
      if (shape.order >= record.order) continue;
      if (!contrastBudget.spend()) break contrast;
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
  auditLeaderCrossings(layout, leaders, textRecords, createBudget("leader_leader_crossing", MAX_PAIR_CHECKS), createBudget("leader_leader_crossing", CROSSING_SEGMENT_BUDGET));
  const reported = scoped ? issues.filter((issue) => !issue.elementId || scoped.ids.has(issue.elementId)) : issues;
  return buildReport(reported, { ...(options.filePath ? { filePath: options.filePath } : {}), width: metrics.width, height: metrics.height }, complete);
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
