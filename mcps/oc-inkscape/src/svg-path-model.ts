/** Absolute-coordinate segment model of SVG path data: parsing, serialization, arc math and flattening. */
import type { Point } from "./types.js";

export interface Segment {
  type: "L" | "C" | "Q" | "A";
  end: Point;
  c1?: Point;
  c2?: Point;
  arc?: { rx: number; ry: number; rotation: number; large: number; sweep: number };
  /** Straight edge that `Z` draws on its own; omitted when serializing. */
  implicit?: boolean;
}
export interface Subpath { start: Point; segments: Segment[]; closed: boolean; }
export interface PathCommand { command: string; values: number[]; }
export interface ParsedPath { subpaths: Subpath[]; commands: PathCommand[]; }

const MAX_PATH_SEGMENTS = 20_000;
const TOKEN = /\s*,?\s*(?:([A-Za-z])|([+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?))/y;
const COUNTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
export const samePoint = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

export function parsePathData(d: string): ParsedPath {
  const invalid = (detail: string): never => { throw new Error(`Invalid path data: ${detail}`); };
  const text = d.trim(), subpaths: Subpath[] = [], commands: PathCommand[] = [];
  let pos = 0, command = "", current: Point = { x: 0, y: 0 }, cubic: Point | null = null, quad: Point | null = null, total = 0;
  let open: Subpath | null = null;
  const peek = (): RegExpExecArray | null => { TOKEN.lastIndex = pos; return TOKEN.exec(text); };
  const number = (flag: boolean): number => {
    if (flag) {
      const match = /\s*,?\s*([01])/y;
      match.lastIndex = pos;
      const hit = match.exec(text) ?? invalid("arc flags must be 0 or 1");
      pos = match.lastIndex;
      return Number(hit[1]);
    }
    const token = peek();
    if (!token || token[2] === undefined) return invalid(`missing number near offset ${pos}`);
    pos = TOKEN.lastIndex;
    return Number(token[2]);
  };
  while (pos < text.length) {
    const token = peek() ?? invalid(`unexpected input near offset ${pos}`);
    if (token[1]) { command = token[1]; pos = TOKEN.lastIndex; }
    else if (!command || command.toUpperCase() === "Z") invalid("numbers without a command");
    const code = command.toUpperCase(), count = COUNTS[code];
    if (count === undefined) invalid(`unknown command "${command}"`);
    if (commands.length === 0 && code !== "M") invalid("path must start with M");
    const values = Array.from({ length: count }, (_unused, index) => number(code === "A" && (index === 3 || index === 4)));
    if (!values.every(Number.isFinite)) invalid("non-finite number");
    const relative = command !== code;
    const at = (x: number, y: number): Point => (relative ? { x: current.x + x, y: current.y + y } : { x, y });
    commands.push({ command: code, values });
    if (code === "Z") {
      if (open) {
        if (!samePoint(current, open.start)) open.segments.push({ type: "L", end: { ...open.start }, implicit: true });
        open.closed = true;
        current = { ...open.start };
        open = null;
      }
      cubic = quad = null;
      continue;
    }
    if (code === "M") {
      current = at(values[0], values[1]);
      open = { start: { ...current }, segments: [], closed: false };
      subpaths.push(open);
      cubic = quad = null;
      command = relative ? "l" : "L";
      continue;
    }
    if (!open) { open = { start: { ...current }, segments: [], closed: false }; subpaths.push(open); }
    let segment: Segment;
    if (code === "L") segment = { type: "L", end: at(values[0], values[1]) };
    else if (code === "H") segment = { type: "L", end: { x: relative ? current.x + values[0] : values[0], y: current.y } };
    else if (code === "V") segment = { type: "L", end: { x: current.x, y: relative ? current.y + values[0] : values[0] } };
    else if (code === "C") segment = { type: "C", c1: at(values[0], values[1]), c2: at(values[2], values[3]), end: at(values[4], values[5]) };
    else if (code === "S") segment = { type: "C", c1: cubic ? { x: 2 * current.x - cubic.x, y: 2 * current.y - cubic.y } : { ...current }, c2: at(values[0], values[1]), end: at(values[2], values[3]) };
    else if (code === "Q") segment = { type: "Q", c1: at(values[0], values[1]), end: at(values[2], values[3]) };
    else if (code === "T") segment = { type: "Q", c1: quad ? { x: 2 * current.x - quad.x, y: 2 * current.y - quad.y } : { ...current }, end: at(values[0], values[1]) };
    else segment = { type: "A", arc: { rx: Math.abs(values[0]), ry: Math.abs(values[1]), rotation: values[2], large: values[3], sweep: values[4] }, end: at(values[5], values[6]) };
    cubic = segment.type === "C" ? segment.c2! : null;
    quad = segment.type === "Q" ? segment.c1! : null;
    open.segments.push(segment);
    current = { ...segment.end };
    total += 1;
    if (total > MAX_PATH_SEGMENTS) invalid(`more than ${MAX_PATH_SEGMENTS} segments`);
  }
  if (subpaths.length === 0) invalid("empty path");
  return { subpaths, commands };
}

export function formatCoordinate(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}
export function serializePath(subpaths: Subpath[]): string {
  const f = formatCoordinate, p = (point: Point): string => `${f(point.x)} ${f(point.y)}`;
  return subpaths.map((subpath) => {
    const parts = [`M ${p(subpath.start)}`];
    subpath.segments.forEach((segment, index) => {
      if (subpath.closed && segment.implicit && segment.type === "L" && index === subpath.segments.length - 1) return;
      if (segment.type === "L") parts.push(`L ${p(segment.end)}`);
      else if (segment.type === "C") parts.push(`C ${p(segment.c1!)} ${p(segment.c2!)} ${p(segment.end)}`);
      else if (segment.type === "Q") parts.push(`Q ${p(segment.c1!)} ${p(segment.end)}`);
      else { const a = segment.arc!; parts.push(`A ${f(a.rx)} ${f(a.ry)} ${f(a.rotation)} ${a.large} ${a.sweep} ${p(segment.end)}`); }
    });
    if (subpath.closed) parts.push("Z");
    return parts.join(" ");
  }).join(" ");
}

export const segmentStart = (subpath: Subpath, index: number): Point => (index === 0 ? subpath.start : subpath.segments[index - 1].end);

interface ArcCenter { cx: number; cy: number; rx: number; ry: number; phi: number; theta: number; delta: number; }
/** Endpoint-to-center conversion (SVG 1.1 F.6.5); `null` when the arc degenerates to a line. */
export function arcCenter(from: Point, segment: Segment): ArcCenter | null {
  const arc = segment.arc!, to = segment.end;
  if (!arc.rx || !arc.ry || samePoint(from, to)) return null;
  let rx = arc.rx, ry = arc.ry;
  const phi = (arc.rotation * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (from.x - to.x) / 2, dy = (from.y - to.y) / 2, x = cos * dx + sin * dy, y = -sin * dx + cos * dy;
  const lambda = (x * x) / (rx * rx) + (y * y) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const top = rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x, bottom = rx * rx * y * y + ry * ry * x * x;
  const coefficient = (arc.large === arc.sweep ? -1 : 1) * Math.sqrt(Math.max(0, top / bottom));
  const cxp = coefficient * ((rx * y) / ry), cyp = coefficient * (-(ry * x) / rx);
  const theta = Math.atan2((y - cyp) / ry, (x - cxp) / rx);
  let delta = Math.atan2((-y - cyp) / ry, (-x - cxp) / rx) - theta;
  if (!arc.sweep && delta > 0) delta -= Math.PI * 2;
  if (arc.sweep && delta < 0) delta += Math.PI * 2;
  return { cx: cos * cxp - sin * cyp + (from.x + to.x) / 2, cy: sin * cxp + cos * cyp + (from.y + to.y) / 2, rx, ry, phi, theta, delta };
}
export function arcPoint(c: ArcCenter, theta: number): Point {
  const cos = Math.cos(c.phi), sin = Math.sin(c.phi);
  return { x: c.cx + c.rx * cos * Math.cos(theta) - c.ry * sin * Math.sin(theta), y: c.cy + c.rx * sin * Math.cos(theta) + c.ry * cos * Math.sin(theta) };
}
/** Exact cubic form of a line or quadratic, or a quarter-arc approximation of an arc. */
export function toCubics(from: Point, segment: Segment): Segment[] {
  const end = { ...segment.end };
  if (segment.type === "C") return [segment];
  if (segment.type === "L") return [{ type: "C", c1: lerp(from, end, 1 / 3), c2: lerp(from, end, 2 / 3), end }];
  if (segment.type === "Q") return [{ type: "C", c1: lerp(from, segment.c1!, 2 / 3), c2: lerp(end, segment.c1!, 2 / 3), end }];
  const center = arcCenter(from, segment);
  if (!center) return toCubics(from, { type: "L", end });
  const pieces = Math.max(1, Math.ceil(Math.abs(center.delta) / (Math.PI / 2) - 1e-9)), step = center.delta / pieces;
  const k = (4 / 3) * Math.tan(step / 4), cos = Math.cos(center.phi), sin = Math.sin(center.phi);
  const tangent = (theta: number): Point => ({ x: -center.rx * cos * Math.sin(theta) - center.ry * sin * Math.cos(theta), y: -center.rx * sin * Math.sin(theta) + center.ry * cos * Math.cos(theta) });
  return Array.from({ length: pieces }, (_unused, index): Segment => {
    const a = center.theta + step * index, b = a + step, p = arcPoint(center, a), q = index === pieces - 1 ? end : arcPoint(center, b);
    const ta = tangent(a), tb = tangent(b);
    return { type: "C", c1: { x: p.x + k * ta.x, y: p.y + k * ta.y }, c2: { x: q.x - k * tb.x, y: q.y - k * tb.y }, end: q };
  });
}
export function segmentPoint(from: Point, segment: Segment, t: number): Point {
  if (segment.type === "L") return lerp(from, segment.end, t);
  if (segment.type === "A") {
    const center = arcCenter(from, segment);
    return center ? arcPoint(center, center.theta + center.delta * t) : lerp(from, segment.end, t);
  }
  const points = segment.type === "C" ? [from, segment.c1!, segment.c2!, segment.end] : [from, segment.c1!, segment.end];
  while (points.length > 1) points.splice(0, points.length, ...points.slice(1).map((point, i) => lerp(points[i], point, t)));
  return points[0];
}
/** Polyline approximation; straight segments stay exact, curves are sampled. */
export function flattenSubpath(subpath: Subpath, samples = 16): Point[] {
  const points: Point[] = [{ ...subpath.start }];
  subpath.segments.forEach((segment, index) => {
    const from = segmentStart(subpath, index), steps = segment.type === "L" ? 1 : samples;
    for (let step = 1; step <= steps; step += 1) {
      const point = step === steps ? segment.end : segmentPoint(from, segment, step / steps);
      if (!samePoint(point, points[points.length - 1])) points.push({ ...point });
    }
  });
  if (subpath.closed && points.length > 1 && samePoint(points[0], points[points.length - 1])) points.pop();
  return points;
}
/** Shoelace area; positive means visually clockwise in SVG's y-down space. */
export function signedArea(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) { const a = points[i], b = points[(i + 1) % points.length]; sum += a.x * b.y - b.x * a.y; }
  return sum / 2;
}
export const nodeCountOf = (subpath: Subpath): number => (subpath.closed && subpath.segments.length > 0 ? subpath.segments.length : subpath.segments.length + 1);
/** Outgoing and incoming segment indexes of a node (`undefined` at open ends). */
export function adjacentSegments(subpath: Subpath, node: number): { into?: number; out?: number } {
  const count = subpath.segments.length, closed = subpath.closed && count > 0;
  return { into: node > 0 ? node - 1 : closed ? count - 1 : undefined, out: node < count ? node : undefined };
}
export interface NodeHandles { point: Point; in?: Point; out?: Point; type: "smooth" | "cusp" | "corner" | "end"; }
export function describeNode(subpath: Subpath, node: number): NodeHandles {
  const point = segmentStart(subpath, node), { into, out } = adjacentSegments(subpath, node);
  const incoming = into === undefined ? undefined : subpath.segments[into], outgoing = out === undefined ? undefined : subpath.segments[out];
  const inHandle = incoming?.type === "C" ? incoming.c2 : incoming?.type === "Q" ? incoming.c1 : undefined;
  const outHandle = outgoing?.type === "C" || outgoing?.type === "Q" ? outgoing.c1 : undefined;
  let type: NodeHandles["type"] = incoming && outgoing ? "corner" : "end";
  if (incoming && outgoing && (inHandle || outHandle)) {
    const a = inHandle ?? segmentStart(subpath, into!), b = outHandle ?? outgoing.end;
    const la = distance(a, point), lb = distance(b, point);
    const dot = la && lb ? ((a.x - point.x) * (b.x - point.x) + (a.y - point.y) * (b.y - point.y)) / (la * lb) : 0;
    type = dot < -0.9999 ? "smooth" : "cusp";
  }
  return { point, ...(inHandle ? { in: inHandle } : {}), ...(outHandle ? { out: outHandle } : {}), type };
}
