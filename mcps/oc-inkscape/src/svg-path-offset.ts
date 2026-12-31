/** Deterministic mitered normal offset of polygons and sampled curves. */
import type { Point } from "./types.js";
import { flattenSubpath, samePoint, signedArea, type Subpath } from "./svg-path-model.js";

const MAX_OFFSET_POINTS = 4000;
interface Edge { a: Point; b: Point; dir: Point; }

function contains(polygon: Point[], p: Point): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function join(previous: Edge, next: Edge, limit: number): Point[] {
  const denominator = previous.dir.x * next.dir.y - previous.dir.y * next.dir.x;
  if (Math.abs(denominator) < 1e-9) return samePoint(previous.b, next.a) ? [previous.b] : [previous.b, next.a];
  const t = ((next.a.x - previous.a.x) * next.dir.y - (next.a.y - previous.a.y) * next.dir.x) / denominator;
  const point = { x: previous.a.x + previous.dir.x * t, y: previous.a.y + previous.dir.y * t };
  return Math.hypot(point.x - previous.b.x, point.y - previous.b.y) > limit ? [previous.b, next.a] : [point];
}

function offsetPolyline(points: Point[], closed: boolean, shift: number): Point[] {
  const count = closed ? points.length : points.length - 1;
  let edges: Edge[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = points[i], b = points[(i + 1) % points.length], length = Math.hypot(b.x - a.x, b.y - a.y);
    const dir = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }, move = { x: dir.y * shift, y: -dir.x * shift };
    edges.push({ a: { x: a.x + move.x, y: a.y + move.y }, b: { x: b.x + move.x, y: b.y + move.y }, dir });
  }
  const limit = Math.abs(shift) * 4;
  for (;;) {
    if (edges.length < (closed ? 3 : 1)) throw new Error("offset_path would collapse the shape; use a smaller distance.");
    const joints = edges.map((edge, i) => (closed || i > 0 ? join(edges[(i - 1 + edges.length) % edges.length], edge, limit) : [edge.a]));
    const reversed = edges.findIndex((edge, i) => {
      const from = joints[i][joints[i].length - 1], next = closed ? joints[(i + 1) % edges.length] : joints[i + 1];
      const to = next ? next[0] : edge.b;
      return (to.x - from.x) * edge.dir.x + (to.y - from.y) * edge.dir.y < -1e-7;
    });
    if (reversed < 0) {
      const out = joints.flat();
      if (!closed) out.push(edges[edges.length - 1].b);
      return out;
    }
    edges = edges.filter((_edge, i) => i !== reversed);
  }
}

/** Positive distance grows closed filled regions (holes shrink); open paths move to the left of travel. */
export function offsetSubpaths(subpaths: Subpath[], distance: number, only?: number): Subpath[] {
  const flat = subpaths.map((subpath) => flattenSubpath(subpath));
  if (flat.reduce((sum, points) => sum + points.length, 0) > MAX_OFFSET_POINTS) throw new Error(`offset_path supports at most ${MAX_OFFSET_POINTS} sampled points; simplify the path first.`);
  return subpaths.map((subpath, index) => {
    if (only !== undefined && only !== index) return subpath;
    const points = flat[index];
    if (points.length < (subpath.closed ? 3 : 2)) throw new Error("offset_path needs a non-degenerate subpath.");
    let shift = distance;
    if (subpath.closed) {
      const depth = flat.filter((other, i) => i !== index && subpaths[i].closed && contains(other, points[0])).length;
      shift = distance * (signedArea(points) >= 0 ? 1 : -1) * (depth % 2 === 0 ? 1 : -1);
    }
    const result = offsetPolyline(points, subpath.closed, shift);
    if (subpath.closed && signedArea(result) * signedArea(points) <= 0) throw new Error("offset_path would collapse the shape; use a smaller distance.");
    const segments = result.slice(1).map((end) => ({ type: "L" as const, end }));
    return { start: result[0], segments: subpath.closed ? [...segments, { type: "L" as const, end: { ...result[0] }, implicit: true }] : segments, closed: subpath.closed };
  });
}
