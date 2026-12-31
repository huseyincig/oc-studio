/** 2D affine matrices for SVG `transform` attributes. */
import type { BoxRect, Point } from "./types.js";
import type { SvgNode } from "./svg-xml.js";

export interface Matrix { a: number; b: number; c: number; d: number; e: number; f: number; }
export const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function multiplyMatrix(a: Matrix, b: Matrix): Matrix {
  return { a: a.a * b.a + a.c * b.b, b: a.b * b.a + a.d * b.b, c: a.a * b.c + a.c * b.d, d: a.b * b.c + a.d * b.d, e: a.a * b.e + a.c * b.f + a.e, f: a.b * b.e + a.d * b.f + a.f };
}
export function parseTransform(attr: string | undefined): Matrix {
  let m = { ...IDENTITY };
  if (!attr) return m;
  const re = /(translate|scale|rotate|matrix|skewX|skewY)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(attr)) !== null) {
    const args = match[2].split(/[\s,]+/).filter(Boolean).map(Number), op = { ...IDENTITY };
    if (match[1] === "translate") { op.e = args[0] || 0; op.f = args[1] || 0; }
    else if (match[1] === "scale") { op.a = args[0] ?? 1; op.d = args[1] ?? args[0] ?? 1; }
    else if (match[1] === "rotate") {
      const angle = ((args[0] || 0) * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle), cx = args[1] || 0, cy = args[2] || 0;
      Object.assign(op, { a: cos, b: sin, c: -sin, d: cos, e: cx - cos * cx + sin * cy, f: cy - sin * cx - cos * cy });
    } else if (match[1] === "matrix" && args.length >= 6) Object.assign(op, { a: args[0], b: args[1], c: args[2], d: args[3], e: args[4], f: args[5] });
    else if (match[1] === "skewX") op.c = Math.tan(((args[0] || 0) * Math.PI) / 180);
    else if (match[1] === "skewY") op.b = Math.tan(((args[0] || 0) * Math.PI) / 180);
    else continue;
    m = multiplyMatrix(m, op);
  }
  return m;
}
export function invertMatrix(m: Matrix): Matrix {
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error("Cannot invert a degenerate ancestor transform (zero scale).");
  return { a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det, e: (m.c * m.f - m.d * m.e) / det, f: (m.b * m.e - m.a * m.f) / det };
}
export function applyMatrix(m: Matrix, p: Point): Point { return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }; }
/** Product of every ancestor `transform`, excluding the node's own. */
export function ancestorMatrix(node: SvgNode): Matrix {
  let matrix = { ...IDENTITY };
  for (let current = node.parent; current; current = current.parent) matrix = multiplyMatrix(parseTransform(current.attrs.transform), matrix);
  return matrix;
}
export function transformRect(rect: BoxRect, m: Matrix): BoxRect {
  const points = [[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x, rect.y + rect.height], [rect.x + rect.width, rect.y + rect.height]].map(([x, y]) => applyMatrix(m, { x, y }));
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), minX = Math.min(...xs), minY = Math.min(...ys);
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}
export function unionBoxes(rects: BoxRect[]): BoxRect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
}
