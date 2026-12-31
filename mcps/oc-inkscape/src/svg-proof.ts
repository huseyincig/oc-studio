/** Non-destructive visual proof variants of a document: silhouette, wireframe, logo sheet and reference comparison. */
import type { BoxRect, Point } from "./types.js";
import type { EmbeddedImage } from "./image-source.js";
import { parseColor } from "./svg-color.js";
import { nodeRootBox } from "./svg-boxes.js";
import { removeGuides } from "./svg-guide.js";
import { ancestorMatrix, applyMatrix, multiplyMatrix, parseTransform, unionBoxes } from "./svg-matrix.js";
import { describeNode, nodeCountOf, parsePathData, segmentStart, type Subpath } from "./svg-path-model.js";
import { cloneSvgNode, createElement, getCanvasMetrics, getEffectiveStyle, setStyleProp, walkNodes, type SvgNode } from "./svg-xml.js";

export type ProofMode = "normal" | "silhouette" | "wireframe" | "logo_sheet";
export const PROOF_MODES: ProofMode[] = ["normal", "silhouette", "wireframe", "logo_sheet"];
const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "textpath", "image"]);
const OPAQUE_SKIP = new Set(["clippath", "mask", "pattern", "filter", "lineargradient", "radialgradient", "style", "title", "desc", "metadata", "namedview"]);
const UNRENDERED = new Set([...OPAQUE_SKIP, "defs", "symbol", "marker"]);
const MAX_ANCHORS = 4000;
const localName = (node: SvgNode): string => (node.name.split(":").pop() ?? node.name).toLowerCase();
const fmt = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
function adopt(parent: SvgNode, child: SvgNode): SvgNode { child.parent = parent; parent.children.push(child); return child; }
const isBackground = (node: SvgNode): boolean => node.attrs.id === "background-rect" || node.attrs.id === "layer-01-background" || node.attrs["inkscape:label"] === "01-background";

const isWhitePaint = (value: string): boolean => {
  const color = parseColor(value);
  return color !== null && color.r >= 242 && color.g >= 242 && color.b >= 242;
};
/** Knockouts only make sense when the art also carries non-white paint; an all-white mark is ink. */
function hasDarkPaint(root: SvgNode): boolean {
  let found = false;
  const inherited = (node: SvgNode, prop: string): string | undefined => {
    for (let current: SvgNode | null = node; current; current = current.parent) {
      const value = getEffectiveStyle(current, prop);
      if (value !== undefined && value !== "inherit") return value;
    }
    return undefined;
  };
  const dark = (paint: string): boolean => paint !== "none" && !isWhitePaint(paint);
  walkNodes(root, (node) => {
    if (found || node.type !== "element" || !SHAPES.has(localName(node))) return;
    for (let current: SvgNode | null = node; current; current = current.parent) {
      if (OPAQUE_SKIP.has(localName(current)) || isBackground(current) || getEffectiveStyle(current, "display") === "none") return;
    }
    const stroked = Number.parseFloat(inherited(node, "stroke-width") ?? "1") !== 0 && Number.parseFloat(inherited(node, "stroke-opacity") ?? "1") !== 0;
    found = dark(inherited(node, "fill") ?? "#000000") || (stroked && dark(inherited(node, "stroke") ?? "none"));
  });
  return found;
}
/** Flatten paint to solid black (silhouette) or hairlines (wireframe) and hide the background layer. */
function repaint(root: SvgNode, mode: "silhouette" | "wireframe", knockouts = false): void {
  const ink = (paint: string): string => (knockouts && isWhitePaint(paint) ? "#ffffff" : "#000000");
  const visit = (node: SvgNode, fill: string, stroke: string): void => {
    if (node.type !== "element") return;
    const tag = localName(node);
    if (OPAQUE_SKIP.has(tag)) return;
    if (isBackground(node)) { setStyleProp(node, "display", "none"); return; }
    const nextFill = getEffectiveStyle(node, "fill") ?? fill, nextStroke = getEffectiveStyle(node, "stroke") ?? stroke;
    for (const prop of ["filter", "mask", "opacity", "fill-opacity", "stroke-opacity", "mix-blend-mode", "fill", "stroke"]) {
      setStyleProp(node, prop, null);
      delete node.attrs[prop];
    }
    if (tag === "image") {
      const rect = node.attrs;
      node.name = "rect";
      node.attrs = Object.fromEntries(Object.entries(rect).filter(([key]) => ["id", "x", "y", "width", "height", "transform", "style"].includes(key)));
    }
    if (SHAPES.has(tag)) {
      if (mode === "silhouette") {
        setStyleProp(node, "fill", nextFill === "none" && tag !== "image" ? "none" : ink(nextFill));
        setStyleProp(node, "stroke", nextStroke === "none" ? "none" : ink(nextStroke));
      } else {
        setStyleProp(node, "fill", "none");
        setStyleProp(node, "stroke", "#333333");
        setStyleProp(node, "stroke-width", "1");
        setStyleProp(node, "vector-effect", "non-scaling-stroke");
        setStyleProp(node, "marker", "none");
      }
    }
    for (const child of node.children) visit(child, nextFill, nextStroke);
  };
  for (const child of root.children) visit(child, "#000000", "none");
}

interface Anchors { points: Point[]; handles: Array<[Point, Point]>; }
function anchorsOf(node: SvgNode): Anchors {
  const n = (key: string): number => Number.parseFloat(node.attrs[key] ?? "") || 0, tag = localName(node);
  const points: Point[] = [], handles: Anchors["handles"] = [];
  if (tag === "path") {
    let subpaths: Subpath[] = [];
    try { subpaths = parsePathData(node.attrs.d ?? "").subpaths; } catch { /* unparseable path: outline only */ }
    for (const subpath of subpaths) {
      for (let i = 0; i < nodeCountOf(subpath); i += 1) points.push(describeNode(subpath, i).point);
      subpath.segments.forEach((segment, i) => {
        if (segment.c1) handles.push([segmentStart(subpath, i), segment.c1]);
        if (segment.type === "C" || segment.type === "Q") handles.push([segment.end, segment.c2 ?? segment.c1!]);
      });
    }
  } else if (tag === "rect" || tag === "image") {
    const x = n("x"), y = n("y"), w = n("width"), h = n("height");
    points.push({ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h });
  } else if (tag === "circle" || tag === "ellipse") {
    const cx = n("cx"), cy = n("cy"), rx = n("rx") || n("r"), ry = n("ry") || n("r");
    points.push({ x: cx + rx, y: cy }, { x: cx, y: cy + ry }, { x: cx - rx, y: cy }, { x: cx, y: cy - ry });
  } else if (tag === "line") points.push({ x: n("x1"), y: n("y1") }, { x: n("x2"), y: n("y2") });
  else if (tag === "polygon" || tag === "polyline") {
    const values = (node.attrs.points ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
    for (let i = 0; i + 1 < values.length; i += 2) points.push({ x: values[i], y: values[i + 1] });
  }
  return { points, handles };
}
export interface ProofReport { truncated?: boolean; }
function addAnchorOverlay(root: SvgNode, source: SvgNode, report: ProofReport): void {
  const metrics = getCanvasMetrics(source), radius = Math.max(metrics.viewBoxWidth, metrics.viewBoxHeight) / 200;
  const lines: SvgNode[] = [], dots: SvgNode[] = [];
  /** One budget for handle lines and dots together. */
  const fits = (count: number): boolean => {
    if (lines.length + dots.length + count <= MAX_ANCHORS) return true;
    report.truncated = true;
    return false;
  };
  const dot = (p: Point, className: string, color: string, r: number): void => { dots.push(createElement("circle", { class: className, cx: fmt(p.x), cy: fmt(p.y), r: fmt(r), style: `fill: ${color}; stroke: none` })); };
  walkNodes(source, (node) => {
    if (node.type !== "element" || report.truncated) return;
    for (let current: SvgNode | null = node; current && current !== source; current = current.parent) {
      if (UNRENDERED.has(localName(current)) || isBackground(current) || getEffectiveStyle(current, "display") === "none") return;
    }
    const matrix = multiplyMatrix(ancestorMatrix(node), parseTransform(node.attrs.transform)), anchors = anchorsOf(node);
    for (const [from, to] of anchors.handles) {
      if (!fits(2)) break;
      const a = applyMatrix(matrix, from), b = applyMatrix(matrix, to);
      lines.push(createElement("line", { class: "oc-handle", x1: fmt(a.x), y1: fmt(a.y), x2: fmt(b.x), y2: fmt(b.y), style: `stroke: #2563eb; stroke-width: ${fmt(radius / 3)}` }));
      dot(b, "oc-handle-end", "#2563eb", radius * 0.6);
    }
    for (const p of anchors.points) {
      if (!fits(1)) break;
      dot(applyMatrix(matrix, p), "oc-anchor", "#dc2626", radius);
    }
  });
  const overlay = adopt(root, createElement("g", { id: "__oc_proof_overlay" }));
  for (const node of [...lines, ...dots]) adopt(overlay, node);
}

function contentBounds(root: SvgNode): BoxRect | null {
  const boxes = root.children
    .filter((child) => child.type === "element" && !isBackground(child) && getEffectiveStyle(child, "display") !== "none")
    .map((child) => nodeRootBox(root, child)).filter((box): box is BoxRect => box !== null && box.width > 0 && box.height > 0);
  return unionBoxes(boxes);
}
/** Black-on-white, white-on-black and true 16/32/64 px proofs of the artwork (background layer excluded). */
function logoSheet(source: SvgNode): SvgNode {
  const flat = cloneSvgNode(source);
  repaint(flat, "silhouette", hasDarkPaint(source));
  const metrics = getCanvasMetrics(source);
  const bounds = contentBounds(source) ?? { x: metrics.viewBoxX, y: metrics.viewBoxY, width: metrics.viewBoxWidth, height: metrics.viewBoxHeight };
  const pad = Math.max(bounds.width, bounds.height) * 0.04;
  const sheet = createElement("svg", {
    xmlns: "http://www.w3.org/2000/svg", "xmlns:xlink": "http://www.w3.org/1999/xlink",
    "xmlns:inkscape": "http://www.inkscape.org/namespaces/inkscape", "xmlns:sodipodi": "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd",
    width: "680", height: "440", viewBox: "0 0 680 440",
  });
  const defs = adopt(sheet, createElement("defs"));
  const symbol = createElement("symbol", { id: "oc-proof-art", viewBox: `${fmt(bounds.x - pad)} ${fmt(bounds.y - pad)} ${fmt(bounds.width + pad * 2)} ${fmt(bounds.height + pad * 2)}` });
  for (const child of flat.children) {
    if (child.type !== "element" || localName(child) === "namedview" || localName(child) === "title") continue;
    if (localName(child) === "defs" || localName(child) === "style") adopt(sheet, child);
    else adopt(symbol, child);
  }
  adopt(defs, symbol);
  const white = adopt(defs, createElement("filter", { id: "oc-proof-white", "color-interpolation-filters": "sRGB" }));
  adopt(white, createElement("feColorMatrix", { type: "matrix", values: "-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0" }));
  const rect = (x: number, y: number, size: number, color: string): void => { adopt(sheet, createElement("rect", { x, y, width: size, height: size, style: `fill: ${color}` })); };
  const use = (x: number, y: number, size: number, extra: Record<string, string | number> = {}): void => {
    adopt(sheet, createElement("use", { href: "#oc-proof-art", "xlink:href": "#oc-proof-art", x, y, width: size, height: size, ...extra }));
  };
  rect(10, 10, 320, "#ffffff");
  use(30, 30, 280, { class: "oc-proof-positive" });
  rect(350, 10, 320, "#000000");
  use(370, 30, 280, { class: "oc-proof-reversed", style: "filter: url(#oc-proof-white)" });
  let x = 40;
  for (const size of [16, 32, 64]) {
    use(x, 350 + (64 - size), size, { class: "oc-proof-size", "data-size": size });
    const label = adopt(sheet, createElement("text", { x, y: 432, style: "font-size: 11px; font-family: sans-serif; fill: #444444" }));
    adopt(label, { type: "text", name: "#text", attrs: {}, children: [], text: `${size}px`, parent: null });
    x += size + 56;
  }
  return sheet;
}

export function buildProof(input: SvgNode, mode: ProofMode, report: ProofReport = {}): SvgNode {
  if (mode === "normal") return cloneSvgNode(input);
  // Guides are tracing aids, never part of the artwork being proofed.
  const source = cloneSvgNode(input);
  removeGuides(source);
  if (mode === "logo_sheet") return logoSheet(source);
  const root = cloneSvgNode(source);
  repaint(root, mode);
  if (mode === "wireframe") addAnchorOverlay(root, source, report);
  return root;
}

export type ReferenceMode = "side_by_side" | "overlay";
export interface ReferenceOptions {
  /** Overlay target in root user units (defaults to the whole viewBox). */
  region?: BoxRect;
  /** Part of the reference to show, in its own pixels. */
  crop?: BoxRect;
}
function referencePicture(image: EmbeddedImage, box: BoxRect, crop: BoxRect | undefined): SvgNode {
  if (!crop) return createElement("image", { href: image.dataUri, x: fmt(box.x), y: fmt(box.y), width: fmt(box.width), height: fmt(box.height), preserveAspectRatio: "xMidYMid meet" });
  // The nested viewport is sized to the crop's aspect: a letterboxed one would show pixels outside the crop.
  const scale = Math.min(box.width / crop.width, box.height / crop.height), width = crop.width * scale, height = crop.height * scale;
  return createElement("svg", {
    x: fmt(box.x + (box.width - width) / 2), y: fmt(box.y + (box.height - height) / 2), width: fmt(width), height: fmt(height),
    viewBox: `${fmt(crop.x)} ${fmt(crop.y)} ${fmt(crop.width)} ${fmt(crop.height)}`, preserveAspectRatio: "none", overflow: "hidden",
  }, [createElement("image", { href: image.dataUri, x: 0, y: 0, width: image.width, height: image.height, preserveAspectRatio: "none" })]);
}
/** Place a reference raster next to the artwork, or translucently over it. */
export function addReference(root: SvgNode, image: EmbeddedImage, mode: ReferenceMode, opacity: number, options: ReferenceOptions = {}): SvgNode {
  const metrics = getCanvasMetrics(root);
  const { viewBoxX: x, viewBoxY: y, viewBoxWidth: width, viewBoxHeight: height } = metrics;
  const picture = (box: BoxRect): SvgNode => referencePicture(image, box, options.crop);
  if (mode === "overlay") {
    const overlay = picture(options.region ?? { x, y, width, height });
    setStyleProp(overlay, "opacity", fmt(opacity));
    adopt(root, overlay);
    return root;
  }
  const gap = width * 0.04, total = width * 2 + gap;
  const art = createElement("svg", { x: 0, y: 0, width: fmt(width), height: fmt(height), viewBox: `${fmt(x)} ${fmt(y)} ${fmt(width)} ${fmt(height)}` });
  for (const child of root.children) adopt(art, child);
  const sheet = createElement("svg", { ...root.attrs, width: fmt(total), height: fmt(height), viewBox: `0 0 ${fmt(total)} ${fmt(height)}` });
  adopt(sheet, art);
  adopt(sheet, picture({ x: width + gap, y: 0, width, height }));
  return sheet;
}
