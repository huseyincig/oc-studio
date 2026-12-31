/** Resolve `<path>` targets and apply pure-TS geometry edits to them. */
import type { PathEdit } from "./types.js";
import { ancestorMatrix, multiplyMatrix, parseTransform } from "./svg-matrix.js";
import { editPathData, type PathEditResult } from "./svg-path-edit.js";
import { findById, parseSvg, serializeSvg, type SvgNode } from "./svg-xml.js";

export function pathTarget(root: SvgNode, targetId: string): SvgNode {
  const target = findById(root, targetId);
  if (!target) throw new Error(`Path "${targetId}" not found.`);
  if ((target.name.split(":").pop() ?? target.name) !== "path") throw new Error(`"${targetId}" is a <${target.name}>, not a <path>. Run doc_path_ops { op: "object_to_path" } first.`);
  return target;
}

export function editPathElement(root: SvgNode, target: SvgNode, edits: PathEdit[]): PathEditResult & { changed: boolean } {
  if (target.attrs["inkscape:path-effect"]) throw new Error(`"${target.attrs.id}" has a Live Path Effect that would override edits; remove it with doc_lpe { action: "remove" } first.`);
  const before = target.attrs.d ?? "", result = editPathData(before, edits);
  target.attrs.d = result.d;
  // Shape parameters and the pre-effect outline would otherwise regenerate the old geometry in the GUI.
  for (const key of Object.keys(target.attrs)) if ((key.startsWith("sodipodi:") && key !== "sodipodi:insensitive") || key === "inkscape:original-d") delete target.attrs[key];
  target.attrs["sodipodi:nodetypes"] = result.nodeTypes;
  root.attrs["xmlns:sodipodi"] ??= "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd";
  return { ...result, changed: result.d !== before };
}

/** Grow (positive) or shrink (negative) paths by a distance in root user units (mean scale under skewed transforms). */
export function offsetPathElements(svgXml: string, targetIds: string[], distance: number): { svg: string; changed: boolean } {
  if (targetIds.length === 0) throw new Error("Path offset requires at least one target id.");
  const root = parseSvg(svgXml);
  let changed = false;
  for (const targetId of new Set(targetIds)) {
    const target = pathTarget(root, targetId);
    const m = multiplyMatrix(ancestorMatrix(target), parseTransform(target.attrs.transform)), scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    if (!(scale > 0)) throw new Error(`"${targetId}" has a degenerate transform and cannot be offset.`);
    changed = editPathElement(root, target, [{ op: "offset_path", distance: distance / scale }]).changed || changed;
  }
  return { svg: serializeSvg(root), changed };
}
