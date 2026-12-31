/** Transforms, lengths and outlines of SVG shapes, in root user units. */
import type { XmlElement } from "./proof-xml.js";

export type Matrix = [number, number, number, number, number, number];
export type Box = [number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
export const MAX_TRANSFORM_LENGTH = 4096;

const PIXELS: Record<string, number> = {
  "": 1, px: 1, pt: 96 / 72, pc: 16, in: 96, mm: 96 / 25.4, cm: 96 / 2.54,
};
const LENGTH = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(px|pt|pc|mm|cm|in|%)?$/i;

/** A length in user units at 96 dpi; undefined for font-relative units or a percentage of an unknown viewport. */
export function resolveLength(value: string, percentOf: number | undefined): number | undefined {
  const text = value.trim();
  const parts = text.length <= 64 ? LENGTH.exec(text) : null;
  if (!parts) return undefined;
  const amount = Number(parts[1]);
  const unit = (parts[2] ?? "").toLowerCase();
  if (unit !== "%") return amount * PIXELS[unit]!;
  return percentOf === undefined ? undefined : (amount / 100) * percentOf;
}

export const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

export const numbers = (value: string | undefined): number[] =>
  (value?.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map(Number);

export function parseTransform(value: string): Matrix {
  let result = IDENTITY;
  // Splitting on ")" keeps unterminated or junk input linear.
  for (const call of value.split(")").slice(0, -1)) {
    const open = call.indexOf("(");
    if (open < 0) continue;
    const kind = call.slice(0, open).split(/[\s,]+/).filter(Boolean).at(-1);
    const v = numbers(call.slice(open + 1));
    const [a = 0, b, c] = v;
    let next = IDENTITY;
    if (kind === "matrix" && v.length === 6) next = v as Matrix;
    else if (kind === "translate") next = [1, 0, 0, 1, a, b ?? 0];
    else if (kind === "scale") next = [a, 0, 0, b ?? a, 0, 0];
    else if (kind === "skewX") next = [1, 0, Math.tan((a * Math.PI) / 180), 1, 0, 0];
    else if (kind === "skewY") next = [1, Math.tan((a * Math.PI) / 180), 0, 1, 0, 0];
    else if (kind === "rotate") {
      const cos = Math.cos((a * Math.PI) / 180);
      const sin = Math.sin((a * Math.PI) / 180);
      next = [cos, sin, -sin, cos, 0, 0];
      if (c !== undefined) next = multiply(multiply([1, 0, 0, 1, b!, c], next), [1, 0, 0, 1, -b!, -c]);
    }
    result = multiply(result, next);
  }
  return result;
}

export function transformed(matrix: Matrix, points: number[]): Box | undefined {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 1 < points.length; index += 2) {
    const x = matrix[0] * points[index]! + matrix[2] * points[index + 1]! + matrix[4];
    const y = matrix[1] * points[index]! + matrix[3] * points[index + 1]! + matrix[5];
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box[0] <= box[2] ? box : undefined;
}

export const corners = (x: number, y: number, width: number, height: number): number[] =>
  [x, y, x + width, y, x, y + height, x + width, y + height];

export interface Viewport { width: number; height: number; }

/** A geometry attribute: 0 when absent, undefined when it cannot be resolved. */
export function coordinate(
  element: XmlElement, name: string, axis: "x" | "y" | "r", viewport: Viewport | undefined,
): number | undefined {
  const value = element.attributes.get(name);
  if (value === undefined) return 0;
  const base = !viewport ? undefined
    : axis === "x" ? viewport.width : axis === "y" ? viewport.height : Math.hypot(viewport.width, viewport.height) / Math.SQRT2;
  return resolveLength(value, base);
}

/** Untransformed outline points; undefined for elements or lengths this audit does not measure. */
export function outline(element: XmlElement, viewport: Viewport | undefined): number[] | undefined {
  const all = (...entries: Array<[string, "x" | "y" | "r"]>): number[] | undefined => {
    const values = entries.map(([name, axis]) => coordinate(element, name, axis, viewport));
    return values.every((value) => value !== undefined) ? values as number[] : undefined;
  };
  switch (element.name) {
    case "rect":
    case "foreignObject": {
      const v = all(["x", "x"], ["y", "y"], ["width", "x"], ["height", "y"]);
      return v && corners(v[0]!, v[1]!, v[2]!, v[3]!);
    }
    case "circle": {
      const v = all(["cx", "x"], ["cy", "y"], ["r", "r"]);
      return v && corners(v[0]! - v[2]!, v[1]! - v[2]!, 2 * v[2]!, 2 * v[2]!);
    }
    case "ellipse": {
      const v = all(["cx", "x"], ["cy", "y"], ["rx", "x"], ["ry", "y"]);
      return v && corners(v[0]! - v[2]!, v[1]! - v[3]!, 2 * v[2]!, 2 * v[3]!);
    }
    case "line":
      return all(["x1", "x"], ["y1", "y"], ["x2", "x"], ["y2", "y"]);
    case "polygon":
    case "polyline":
      return numbers(element.attributes.get("points"));
    default:
      return undefined;
  }
}
