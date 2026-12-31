/** Inkscape 1.4 multi-page (`<inkscape:page>`) and persistent guide helpers inside `sodipodi:namedview`. */
import type { AddPageOp, CreateGuideOp, DeletePageOp, ResizePageOp } from "./types.js";
import { type SvgNode } from "./svg-xml.js";
export interface PageInfo {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    label?: string;
    margin?: string;
}
export declare function listPages(root: SvgNode): PageInfo[];
/** Adds a page to the right of the existing ones; the first call also records the current canvas as page 1. */
export declare function addPage(root: SvgNode, op: AddPageOp): string[];
export declare function resizePage(root: SvgNode, op: ResizePageOp): void;
/** The first page mirrors the root viewBox, so canvas resizes must carry it along. */
export declare function syncFirstPage(root: SvgNode): void;
export declare function deletePage(root: SvgNode, op: DeletePageOp): void;
/** Guides are stored y-up (file y = page height - SVG y) with a normal vector, as Inkscape 1.x writes them. */
export declare function addGuide(root: SvgNode, op: CreateGuideOp, id: string): void;
//# sourceMappingURL=svg-pages.d.ts.map