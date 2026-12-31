/** Non-printing reference guide layers: kept in the working document, ignored by audits, removed from proofs and exports. */
import type { SvgNode } from "./svg-xml.js";

export const GUIDE_ATTR = "data-oc-guide";
export const isGuideNode = (node: SvgNode): boolean => node.attrs[GUIDE_ATTR] === "true";

/** Drop every guide subtree in place; returns whether the document had one. */
export function removeGuides(node: SvgNode): boolean {
  const kept = node.children.filter((child) => !(child.type === "element" && isGuideNode(child)));
  let found = kept.length !== node.children.length;
  node.children = kept;
  for (const child of kept) if (removeGuides(child)) found = true;
  return found;
}
