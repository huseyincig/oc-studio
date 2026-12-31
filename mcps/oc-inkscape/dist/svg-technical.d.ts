/** Technical drawing helpers: isometric projection, dimension lines and callouts. */
import type { CreateCalloutOp, CreateDimensionOp, ProjectIsometricOp } from "./types.js";
import { type SvgNode } from "./svg-xml.js";
/** Project a node onto an isometric plane about a root-space origin (default: its bounds center). */
export declare function projectIsometric(root: SvgNode, target: SvgNode, op: ProjectIsometricOp): void;
export declare function createDimension(op: CreateDimensionOp, id: string, markerId: string, labelId?: string): {
    group: SvgNode;
    marker: SvgNode;
    value: number;
};
export declare function createCallout(op: CreateCalloutOp, id: string, labelId?: string): SvgNode;
//# sourceMappingURL=svg-technical.d.ts.map