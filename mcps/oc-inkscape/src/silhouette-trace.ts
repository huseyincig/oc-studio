/** Single outer contour of a PNG cut-out, inserted as a dashed non-printing guide path. */
import type { BoxRect, Point } from "./types.js";
import { decodePngRows, pixelChannels } from "./png-inspect.js";
import { createElement, findById, generateUniqueId, getCanvasMetrics, parseSvg, serializeSvg } from "./svg-xml.js";
import { GUIDE_ATTR, isGuideNode } from "./svg-guide.js";

const MAX_TRACE_PIXELS = 16_000_000, MAX_CONTOUR_VERTICES = 200_000, BACKGROUND_TOLERANCE = 32, CORNER_COSINE = 0.5;
const MAX_SIMPLIFY_DISTANCES = 20_000_000, FULL_FRAME_RATIO = 0.97;
const NOISY_OUTLINE = "Silhouette outline is too noisy to trace; raise alphaThreshold or use a cleaner cut-out.";
export interface Silhouette {
  points: Point[]; width: number; height: number; mode: "alpha" | "corner-bg";
  /** No subject was separated: the outline is essentially the image frame. */
  fullFrame: boolean;
}

function foregroundMask(rgba: Uint8Array, width: number, height: number, alphaThreshold: number): { mask: Uint8Array; mode: Silhouette["mode"] } {
  const total = width * height, mask = new Uint8Array(total);
  let transparent = false;
  for (let i = 0; i < total; i += 1) if (rgba[i * 4 + 3] >= alphaThreshold) mask[i] = 1; else transparent = true;
  if (transparent) return { mask, mode: "alpha" };
  // Fully opaque: remove whatever is edge-connected and close to the corner colour.
  const corners = [0, width - 1, total - width, total - 1];
  const background = [0, 1, 2].map((channel) => { const values = corners.map((i) => rgba[i * 4 + channel]).sort((a, b) => a - b); return (values[1] + values[2]) / 2; });
  const queue = new Int32Array(total);
  let tail = 0;
  const visit = (i: number): void => {
    if (mask[i] && Math.hypot(rgba[i * 4] - background[0], rgba[i * 4 + 1] - background[1], rgba[i * 4 + 2] - background[2]) <= BACKGROUND_TOLERANCE) { mask[i] = 0; queue[tail++] = i; }
  };
  for (let x = 0; x < width; x += 1) { visit(x); visit(total - width + x); }
  for (let y = 0; y < height; y += 1) { visit(y * width); visit(y * width + width - 1); }
  for (let head = 0; head < tail; head += 1) {
    const i = queue[head], x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < total - width) visit(i + width);
  }
  return { mask, mode: "corner-bg" };
}
/** Keep the largest 8-connected component; `start` is its first pixel in scan order. */
function largestComponent(mask: Uint8Array, width: number, height: number): { labels: Int32Array; label: number; start: number } | null {
  const labels = new Int32Array(mask.length), queue = new Int32Array(mask.length);
  let label = 0, best = { label: 0, start: -1, size: 0 };
  for (let seed = 0; seed < mask.length; seed += 1) {
    if (!mask[seed] || labels[seed]) continue;
    labels[seed] = ++label;
    queue[0] = seed;
    let tail = 1;
    for (let head = 0; head < tail; head += 1) {
      const x = queue[head] % width, y = (queue[head] - x) / width;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
        const n = ny * width + nx;
        if (mask[n] && !labels[n]) { labels[n] = label; queue[tail++] = n; }
      }
    }
    if (tail > best.size) best = { label, start: seed, size: tail };
  }
  return best.size ? { labels, label: best.label, start: best.start } : null;
}
/** Follow the pixel edges clockwise (foreground on the right), returning the turning corners. */
function outerBoundary(filled: (x: number, y: number) => boolean, startX: number, startY: number): Point[] {
  const steps = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const aheadLeft = [[0, -1], [0, 0], [-1, 0], [-1, -1]], aheadRight = [[0, 0], [-1, 0], [-1, -1], [0, -1]];
  const points: Point[] = [{ x: startX, y: startY }];
  let x = startX, y = startY, direction = 0;
  for (;;) {
    x += steps[direction][0]; y += steps[direction][1];
    // Preferring the left turn keeps diagonally touching pixels in the same outline.
    const next = filled(x + aheadLeft[direction][0], y + aheadLeft[direction][1]) ? (direction + 3) % 4
      : filled(x + aheadRight[direction][0], y + aheadRight[direction][1]) ? direction : (direction + 1) % 4;
    if (x === startX && y === startY && next === 0) return points;
    if (next !== direction) points.push({ x, y });
    if (points.length > MAX_CONTOUR_VERTICES) throw new Error(NOISY_OUTLINE);
    direction = next;
  }
}
function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
/** Ramer-Douglas-Peucker on a closed ring, split at the vertex farthest from the first. */
export function simplifyRing(points: Point[], tolerance: number, budget = MAX_SIMPLIFY_DISTANCES): Point[] {
  let spent = 0;
  const ring = [...points, points[0]], keep = new Uint8Array(ring.length);
  let far = 0;
  for (let i = 1; i < points.length; i += 1) if (Math.hypot(points[i].x - points[0].x, points[i].y - points[0].y) > Math.hypot(points[far].x - points[0].x, points[far].y - points[0].y)) far = i;
  keep[0] = keep[far] = 1;
  const stack: Array<[number, number]> = [[0, far], [far, ring.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    if ((spent += to - from - 1) > budget) throw new Error(NOISY_OUTLINE);
    let index = -1, worst = tolerance;
    for (let i = from + 1; i < to; i += 1) {
      const d = segmentDistance(ring[i], ring[from], ring[to]);
      if (d > worst) { worst = d; index = i; }
    }
    if (index >= 0) { keep[index] = 1; stack.push([from, index], [index, to]); }
  }
  const result = points.filter((_, i) => keep[i]);
  return result.length >= 3 ? result : points;
}
export function traceSilhouette(png: Uint8Array, options: { alphaThreshold: number; simplifyTolerance: number }): Silhouette {
  let rgba = new Uint8Array(0);
  const { width, height } = decodePngRows(png, (row, y, colorType, rowWidth, rowCount) => {
    if (y === 0) rgba = new Uint8Array(rowWidth * rowCount * 4);
    for (let x = 0; x < rowWidth; x += 1) rgba.set(pixelChannels(row, x, colorType), (y * rowWidth + x) * 4);
  }, MAX_TRACE_PIXELS);
  const { mask, mode } = foregroundMask(rgba, width, height, options.alphaThreshold);
  const component = largestComponent(mask, width, height);
  if (!component) throw new Error("No foreground found in the image; lower alphaThreshold or use an image with a distinct subject.");
  const { labels, label, start } = component;
  const filled = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x] === label;
  const outline = outerBoundary(filled, start % width, Math.floor(start / width));
  const area = Math.abs(outline.reduce((sum, p, i) => { const q = outline[(i + 1) % outline.length]; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2;
  return { points: simplifyRing(outline, options.simplifyTolerance), width, height, mode, fullFrame: area >= width * height * FULL_FRAME_RATIO };
}

const fmt = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
/** Closed path data; smoothing uses Catmull-Rom cubics and keeps turns sharper than 60 degrees as corners. */
function pathData(points: Point[], smooth: boolean): string {
  const at = (i: number): Point => points[(i + points.length) % points.length];
  const tangents = points.map((p, i) => {
    const a = at(i - 1), b = at(i + 1), ux = p.x - a.x, uy = p.y - a.y, vx = b.x - p.x, vy = b.y - p.y;
    const sharp = !smooth || (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1) < CORNER_COSINE;
    return sharp ? { x: 0, y: 0 } : { x: (b.x - a.x) / 6, y: (b.y - a.y) / 6 };
  });
  const pair = (x: number, y: number): string => `${fmt(x)} ${fmt(y)}`;
  const segments = points.map((p, i) => {
    // A handle longer than a third of its segment overshoots where a long edge meets a short corner.
    const q = at(i + 1), limit = Math.hypot(q.x - p.x, q.y - p.y) / 3;
    const clamp = (handle: Point): Point => { const scale = Math.min(1, limit / (Math.hypot(handle.x, handle.y) || 1)); return { x: handle.x * scale, y: handle.y * scale }; };
    const s = clamp(tangents[i]), t = clamp(tangents[(i + 1) % points.length]);
    return s.x || s.y || t.x || t.y ? `C${pair(p.x + s.x, p.y + s.y)} ${pair(q.x - t.x, q.y - t.y)} ${pair(q.x, q.y)}` : `L${pair(q.x, q.y)}`;
  });
  return `M${pair(points[0].x, points[0].y)} ${segments.join(" ")} Z`;
}
export interface GuideOptions { targetRegion?: BoxRect; layerId: string; smooth: boolean; }
/** Fit the image frame into the target (meet, centred) and add the outline to the guide layer. */
export function addSilhouetteGuide(svg: string, silhouette: Silhouette, options: GuideOptions): { svg: string; pathId: string; bounds: BoxRect } {
  const root = parseSvg(svg), metrics = getCanvasMetrics(root);
  const region = options.targetRegion ?? { x: metrics.viewBoxX, y: metrics.viewBoxY, width: metrics.viewBoxWidth, height: metrics.viewBoxHeight };
  const scale = Math.min(region.width / silhouette.width, region.height / silhouette.height);
  const left = region.x + (region.width - silhouette.width * scale) / 2, top = region.y + (region.height - silhouette.height * scale) / 2;
  const points = silhouette.points.map((p) => ({ x: left + p.x * scale, y: top + p.y * scale }));
  let layer = findById(root, options.layerId);
  if (layer && !(layer.name === "g" && isGuideNode(layer))) throw new Error(`layerId "${options.layerId}" already names artwork; choose a new id or an existing guide layer.`);
  if (!layer) {
    root.attrs["xmlns:inkscape"] ??= "http://www.inkscape.org/namespaces/inkscape";
    root.attrs["xmlns:sodipodi"] ??= "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd";
    layer = createElement("g", { id: options.layerId, "inkscape:groupmode": "layer", "inkscape:label": options.layerId, "sodipodi:insensitive": "true", [GUIDE_ATTR]: "true", style: "opacity: 0.45" });
    layer.parent = root;
    root.children.push(layer);
  }
  const pathId = generateUniqueId(root, "silhouette"), stroke = Math.max(metrics.viewBoxWidth, metrics.viewBoxHeight) / 500;
  const shape = createElement("path", { id: pathId, d: pathData(points, options.smooth), style: `fill: none; stroke: #00a8e8; stroke-width: ${fmt(stroke)}; stroke-dasharray: ${fmt(stroke * 4)} ${fmt(stroke * 3)}` });
  shape.parent = layer;
  layer.children.push(shape);
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const round = (value: number): number => Number(fmt(value));
  const minX = xs.reduce((a, b) => Math.min(a, b)), minY = ys.reduce((a, b) => Math.min(a, b));
  const bounds = { x: round(minX), y: round(minY), width: round(xs.reduce((a, b) => Math.max(a, b)) - minX), height: round(ys.reduce((a, b) => Math.max(a, b)) - minY) };
  return { svg: serializeSvg(root), pathId, bounds };
}
