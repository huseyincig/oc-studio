export const GUIDE_ATTR = "data-oc-guide";
export const isGuideNode = (node) => node.attrs[GUIDE_ATTR] === "true";
/** Drop every guide subtree in place; returns whether the document had one. */
export function removeGuides(node) {
    const kept = node.children.filter((child) => !(child.type === "element" && isGuideNode(child)));
    let found = kept.length !== node.children.length;
    node.children = kept;
    for (const child of kept)
        if (removeGuides(child))
            found = true;
    return found;
}
//# sourceMappingURL=svg-guide.js.map