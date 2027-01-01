/** Inkscape 1.4 multi-page (`<inkscape:page>`) and persistent guide helpers inside `sodipodi:namedview`. */
import type { AddPageOp, CreateGuideOp, DeletePageOp, ReorderPageOp, ResizePageOp } from "./types.js";
import { createElement, findById, generateUniqueId, getCanvasMetrics, removeNode, setNodeAttrs, type CanvasMetrics, type SvgNode } from "./svg-xml.js";

export interface PageInfo { id: string; x: number; y: number; width: number; height: number; label?: string; margin?: string; }
const PAGE_GAP = 20;
const localName = (name: string): string => name.split(":").pop() ?? name;
const fmt = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
function positive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`Page ${label} must be a positive number.`);
  return value;
}
function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
  return value;
}
const findNamedview = (root: SvgNode): SvgNode | undefined => root.children.find((child) => child.type === "element" && localName(child.name) === "namedview");
const pageNodes = (root: SvgNode): SvgNode[] => (findNamedview(root)?.children ?? []).filter((child) => child.type === "element" && localName(child.name) === "page");

function ensureNamedview(root: SvgNode): SvgNode {
  root.attrs["xmlns:inkscape"] ??= "http://www.inkscape.org/namespaces/inkscape";
  root.attrs["xmlns:sodipodi"] ??= "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd";
  const existing = findNamedview(root);
  if (existing) return existing;
  const view = createElement("sodipodi:namedview", { id: generateUniqueId(root, "namedview") });
  view.parent = root;
  root.children.unshift(view);
  return view;
}
function append(parent: SvgNode, child: SvgNode): void { child.parent = parent; parent.children.push(child); }

/** Returns SVG canvas coordinates; the XML `x`/`y` are relative to the viewBox origin, as Inkscape 1.4 reads them. */
export function listPages(root: SvgNode): PageInfo[] {
  const { viewBoxX, viewBoxY } = getCanvasMetrics(root);
  return pageNodes(root).map((node) => ({
    id: node.attrs.id ?? "", x: Number(fmt(viewBoxX + (Number(node.attrs.x) || 0))), y: Number(fmt(viewBoxY + (Number(node.attrs.y) || 0))),
    width: Number(node.attrs.width) || 0, height: Number(node.attrs.height) || 0,
    ...(node.attrs["inkscape:label"] ? { label: node.attrs["inkscape:label"] } : {}), ...(node.attrs.margin ? { margin: node.attrs.margin } : {}),
  }));
}
function newPage(root: SvgNode, id: string, x: number, y: number, width: number, height: number, label?: string, margin?: number): SvgNode {
  const page = createElement("inkscape:page", { id, x: fmt(x), y: fmt(y), width: fmt(width), height: fmt(height), "inkscape:label": label, margin: margin === undefined ? undefined : fmt(finite(margin, "margin")) });
  append(ensureNamedview(root), page);
  return page;
}
/** Adds a page to the right of the existing ones; the first call also records the current canvas as page 1. */
export function addPage(root: SvgNode, op: AddPageOp): string[] {
  const created: string[] = [];
  if (op.id && findById(root, op.id)) throw new Error(`ID already exists: ${op.id}`);
  const metrics = getCanvasMetrics(root);
  if (pageNodes(root).length === 0) {
    const id = generateUniqueId(root, "page");
    newPage(root, id, 0, 0, metrics.viewBoxWidth, metrics.viewBoxHeight);
    created.push(id);
  }
  const pages = listPages(root), first = pages[0];
  const id = op.id ?? generateUniqueId(root, "page");
  const width = positive(op.width ?? first.width, "width"), height = positive(op.height ?? first.height, "height");
  const x = finite(op.x ?? Math.max(...pages.map((page) => page.x + page.width)) + PAGE_GAP, "x"), y = finite(op.y ?? first.y, "y");
  newPage(root, id, x - metrics.viewBoxX, y - metrics.viewBoxY, width, height, op.label, op.margin);
  return [id, ...created];
}
function mustFindPage(root: SvgNode, pageId: string): { node: SvgNode; index: number } {
  const nodes = pageNodes(root), index = nodes.findIndex((node) => node.attrs.id === pageId);
  if (index < 0) throw new Error(`Page "${pageId}" not found.`);
  return { node: nodes[index], index };
}
function scaledLength(original: string | undefined, ratio: number, fallback: number): string {
  const match = original?.trim().match(/^(\d*\.?\d+)\s*([a-z]*)$/i);
  return match ? `${fmt(Number(match[1]) * ratio)}${match[2]}` : fmt(fallback);
}
export function resizePage(root: SvgNode, op: ResizePageOp): void {
  const { node, index } = mustFindPage(root, op.pageId), current = listPages(root)[index];
  const next = {
    x: finite(op.x ?? current.x, "x"), y: finite(op.y ?? current.y, "y"),
    width: positive(op.width ?? current.width, "width"), height: positive(op.height ?? current.height, "height"),
  };
  const before = getCanvasMetrics(root);
  setNodeAttrs(node, {
    x: fmt(next.x - before.viewBoxX), y: fmt(next.y - before.viewBoxY), width: fmt(next.width), height: fmt(next.height),
    ...(op.label !== undefined ? { "inkscape:label": op.label } : {}), ...(op.margin !== undefined ? { margin: fmt(finite(op.margin, "margin")) } : {}),
  });
  if (index !== 0) return;
  syncRootToPage(root, next);
  reanchorPages(root, before, getCanvasMetrics(root));
}
function syncRootToPage(root: SvgNode, next: { x: number; y: number; width: number; height: number }): void {
  const metrics = getCanvasMetrics(root);
  setNodeAttrs(root, {
    width: scaledLength(root.attrs.width, next.width / metrics.viewBoxWidth, next.width),
    height: scaledLength(root.attrs.height, next.height / metrics.viewBoxHeight, next.height),
    viewBox: `${fmt(next.x)} ${fmt(next.y)} ${fmt(next.width)} ${fmt(next.height)}`,
  });
}
/** Guide positions are relative to the viewBox, so re-express them when it moves. */
function reanchorGuides(root: SvgNode, before: CanvasMetrics, after: CanvasMetrics): void {
  for (const guide of findNamedview(root)?.children ?? []) {
    if (localName(guide.name) !== "guide") continue;
    const [x, y] = (guide.attrs.position ?? "").split(",").map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const shiftY = after.viewBoxY + after.viewBoxHeight - before.viewBoxY - before.viewBoxHeight;
    setNodeAttrs(guide, { position: `${fmt(x + before.viewBoxX - after.viewBoxX)},${fmt(y + shiftY)}` });
  }
}
/** Page positions are relative to the viewBox too; shift them so each page stays put on the canvas. */
function reanchorPages(root: SvgNode, before: CanvasMetrics, after: CanvasMetrics): void {
  for (const page of pageNodes(root)) {
    setNodeAttrs(page, {
      x: fmt((Number(page.attrs.x) || 0) + before.viewBoxX - after.viewBoxX),
      y: fmt((Number(page.attrs.y) || 0) + before.viewBoxY - after.viewBoxY),
    });
  }
}
/** Moves one page to another position; the page that ends up first becomes the document viewport. Returns its id. */
export function reorderPage(root: SvgNode, op: ReorderPageOp): string | undefined {
  const nodes = pageNodes(root);
  if (nodes.length === 0) throw new Error("The document has no pages to reorder; add one with add_page.");
  for (const key of ["fromPage", "toPage"] as const) {
    if (!Number.isInteger(op[key]) || op[key] < 1 || op[key] > nodes.length) throw new Error(`${key} must be an integer from 1 to ${nodes.length}.`);
  }
  const view = findNamedview(root)!, slots = nodes.map((node) => view.children.indexOf(node)), ordered = [...nodes];
  const [moved] = ordered.splice(op.fromPage - 1, 1);
  ordered.splice(op.toPage - 1, 0, moved);
  slots.forEach((slot, index) => { view.children[slot] = ordered[index]; });
  if (ordered[0] !== nodes[0]) {
    const before = getCanvasMetrics(root);
    syncRootToPage(root, listPages(root)[0]);
    const after = getCanvasMetrics(root);
    reanchorGuides(root, before, after);
    reanchorPages(root, before, after);
  }
  return moved.attrs.id;
}
/** The first page mirrors the root viewBox, so canvas resizes must carry it along. */
export function syncFirstPage(root: SvgNode): void {
  const first = pageNodes(root)[0];
  if (!first) return;
  const metrics = getCanvasMetrics(root);
  setNodeAttrs(first, { x: "0", y: "0", width: fmt(metrics.viewBoxWidth), height: fmt(metrics.viewBoxHeight) });
}
export function deletePage(root: SvgNode, op: DeletePageOp): void {
  const { node, index } = mustFindPage(root, op.pageId);
  if (index === 0) throw new Error("The first page defines the document viewport and cannot be deleted.");
  removeNode(node);
}

/** Guides are stored y-up (file y = page height - SVG y) with a normal vector, as Inkscape 1.x writes them. */
export function addGuide(root: SvgNode, op: CreateGuideOp, id: string): void {
  const angle = op.orientation === "horizontal" ? 0 : op.orientation === "vertical" ? 90 : finite(op.angle ?? Number.NaN, "Guide orientation or angle");
  const metrics = getCanvasMetrics(root), radians = (angle * Math.PI) / 180;
  const x = finite(op.x ?? metrics.viewBoxX, "Guide x"), y = finite(op.y ?? metrics.viewBoxY, "Guide y");
  append(ensureNamedview(root), createElement("sodipodi:guide", {
    id, position: `${fmt(x - metrics.viewBoxX)},${fmt(metrics.viewBoxHeight - (y - metrics.viewBoxY))}`,
    orientation: `${fmt(Math.sin(radians))},${fmt(Math.cos(radians))}`, "inkscape:label": op.label, "inkscape:locked": op.locked === true ? "true" : "false",
  }));
}
