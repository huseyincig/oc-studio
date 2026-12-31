/** Isolate one top-level layer while keeping every definition it can depend on. */
import { cloneSvgNode, collectNodeRefs, createElement, findById, walkNodes, type SvgNode } from "./svg-xml.js";

const RESOURCES = new Set(["defs", "metadata", "style", "namedview", "lineargradient", "radialgradient", "meshgradient", "solidcolor", "pattern", "filter", "clippath", "mask", "marker", "symbol", "path-effect"]);
const localName = (node: SvgNode): string => (node.name.split(":").pop() ?? node.name).toLowerCase();
function adopt(parent: SvgNode, child: SvgNode): void { child.parent = parent; parent.children.push(child); }

export function isolateLayer(root: SvgNode, layerId: string): SvgNode {
  const clone = cloneSvgNode(root), kept: SvgNode[] = [], removed: SvgNode[] = [];
  for (const child of clone.children) {
    if (child.type !== "element") continue;
    (RESOURCES.has(localName(child)) || child.attrs.id === layerId ? kept : removed).push(child);
  }
  clone.children = kept;
  const extra = createElement("defs");
  const harvest = (node: SvgNode): void => {
    if (node.type !== "element") return;
    if (RESOURCES.has(localName(node))) {
      for (const item of localName(node) === "defs" ? [...node.children] : [node]) adopt(extra, item);
      return;
    }
    node.children.forEach(harvest);
  };
  removed.forEach(harvest);
  if (extra.children.length > 0) { extra.parent = clone; clone.children.unshift(extra); }
  const pending = new Set<string>();
  walkNodes(clone, (node) => collectNodeRefs(node, pending));
  for (const id of pending) {
    if (findById(clone, id)) continue;
    const source = findById(root, id);
    if (!source) continue;
    const copy = cloneSvgNode(source);
    if (!extra.parent) { extra.parent = clone; clone.children.unshift(extra); }
    adopt(extra, copy);
    walkNodes(copy, (node) => collectNodeRefs(node, pending));
  }
  return clone;
}
