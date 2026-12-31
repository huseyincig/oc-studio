/** Technical drawing helpers: isometric projection, dimension lines and callouts. */
import type { CreateCalloutOp, CreateDimensionOp, Point, ProjectIsometricOp } from "./types.js";
import { createLine, createMarker, createText, formatTransform } from "./svg-builders.js";
import { ancestorMatrix, invertMatrix, multiplyMatrix, type Matrix } from "./svg-matrix.js";
import { nodeRootBox } from "./svg-boxes.js";
import { createElement, setStyleProp, type SvgNode } from "./svg-xml.js";

const COS = Math.cos(Math.PI / 6), SIN = Math.sin(Math.PI / 6);
const PLANES: Record<ProjectIsometricOp["plane"], Matrix> = {
  top: { a: COS, b: SIN, c: -COS, d: SIN, e: 0, f: 0 },
  left: { a: COS, b: SIN, c: 0, d: 1, e: 0, f: 0 },
  right: { a: COS, b: -SIN, c: 0, d: 1, e: 0, f: 0 },
};
const fmt = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
function point(value: Point | undefined, label: string): Point {
  if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) throw new Error(`${label} must be {x, y} with finite numbers.`);
  return value;
}
function adopt(parent: SvgNode, children: SvgNode[]): void { for (const child of children) { child.parent = parent; parent.children.push(child); } }

/** Project a node onto an isometric plane about a root-space origin (default: its bounds center). */
export function projectIsometric(root: SvgNode, target: SvgNode, op: ProjectIsometricOp): void {
  const plane = PLANES[op.plane];
  if (!plane) throw new Error('project_isometric plane must be "top", "left" or "right".');
  let origin = op.origin;
  if (!origin) {
    const box = nodeRootBox(root, target);
    if (!box) throw new Error("project_isometric needs `origin` for an element without computable bounds.");
    origin = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  const o = point(origin, "origin"), parent = ancestorMatrix(target);
  const about: Matrix = { ...plane, e: o.x - (plane.a * o.x + plane.c * o.y), f: o.y - (plane.b * o.x + plane.d * o.y) };
  const local = multiplyMatrix(invertMatrix(parent), multiplyMatrix(about, parent));
  const prefix = formatTransform({ matrix: [local.a, local.b, local.c, local.d, local.e, local.f] });
  target.attrs.transform = target.attrs.transform?.trim() ? `${prefix} ${target.attrs.transform.trim()}` : prefix;
}

export function createDimension(op: CreateDimensionOp, id: string, markerId: string, labelId = `${id}-label`): { group: SvgNode; marker: SvgNode; value: number } {
  const from = point(op.from, "from"), to = point(op.to, "to"), length = Math.hypot(to.x - from.x, to.y - from.y);
  if (!(length > 1e-9)) throw new Error("create_dimension needs two distinct points.");
  const ux = (to.x - from.x) / length, uy = (to.y - from.y) / length, nx = -uy, ny = ux;
  const offset = op.offset ?? 24, side = offset < 0 ? -1 : 1, size = op.fontSize ?? 12, color = op.color ?? "#1f2937";
  const style = { stroke: color, "stroke-width": op.strokeWidth ?? 1, fill: "none" };
  const at = (p: Point, d: number): Point => ({ x: p.x + nx * d, y: p.y + ny * d });
  const line = (a: Point, b: Point): SvgNode => createLine({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, style });
  const extension = (p: Point): SvgNode => line(at(p, side * 2), at(p, offset + side * 6));
  const main = line(at(from, offset), at(to, offset));
  setStyleProp(main, "marker-start", `url(#${markerId})`);
  setStyleProp(main, "marker-end", `url(#${markerId})`);
  const value = length * (op.scale ?? 1), precision = Math.max(0, Math.min(6, Math.trunc(op.precision ?? 2)));
  const label = op.label ?? `${Number(value.toFixed(precision))}${op.unit ? ` ${op.unit}` : ""}`;
  const mid = at({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, offset);
  let angle = (Math.atan2(uy, ux) * 180) / Math.PI;
  if (angle > 90) angle -= 180; else if (angle <= -90) angle += 180;
  const text = createText({ id: labelId, text: label, x: mid.x, y: mid.y - size * 0.35, fontSize: size, fill: color, textAnchor: "middle", ...(op.fontFamily ? { fontFamily: op.fontFamily } : {}) });
  if (angle) text.attrs.transform = `rotate(${fmt(angle)} ${fmt(mid.x)} ${fmt(mid.y)})`;
  const group = createElement("g", { id, "inkscape:label": `dimension ${label}` });
  adopt(group, [extension(from), extension(to), main, text]);
  return { group, marker: createMarker({ id: markerId, kind: "arrow", color, size: op.arrowSize ?? 8, orient: "auto-start-reverse" }), value };
}

export function createCallout(op: CreateCalloutOp, id: string, labelId = `${id}-label`): SvgNode {
  const anchor = point(op.anchor, "anchor"), label = point(op.label, "label");
  if (typeof op.text !== "string" || !op.text) throw new Error("create_callout requires `text`.");
  const size = op.fontSize ?? 12, color = op.color ?? "#1f2937", leftward = label.x < anchor.x, shelf = leftward ? 16 : -16;
  const leader = createElement("polyline", { points: `${fmt(anchor.x)},${fmt(anchor.y)} ${fmt(label.x + shelf)},${fmt(label.y)} ${fmt(label.x)},${fmt(label.y)}` });
  setStyleProp(leader, "fill", "none");
  setStyleProp(leader, "stroke", color);
  setStyleProp(leader, "stroke-width", op.strokeWidth ?? 1);
  const dot = createElement("circle", { cx: fmt(anchor.x), cy: fmt(anchor.y), r: fmt(op.dotRadius ?? 3), fill: color });
  const text = createText({ id: labelId, text: op.text, x: label.x + (leftward ? -4 : 4), y: label.y + size * 0.35, fontSize: size, fill: color, textAnchor: leftward ? "end" : "start", ...(op.fontFamily ? { fontFamily: op.fontFamily } : {}) });
  const group = createElement("g", { id, "inkscape:label": "callout" });
  adopt(group, [leader, dot, text]);
  return group;
}
