/** Node-level editing of SVG path data by subpath and node index. */
import type { PathEdit } from "./types.js";
export interface PathEditResult {
    d: string;
    nodeTypes: string;
}
export declare function editPathData(d: string, edits: PathEdit[]): PathEditResult;
//# sourceMappingURL=svg-path-edit.d.ts.map