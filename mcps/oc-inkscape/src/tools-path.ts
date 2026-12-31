/** Pure-TS Bezier path inspection and node editing MCP tools (no Inkscape binary required). */
import type { JsonObject, PathEdit, ToolDefinition, ToolResult } from "./types.js";
import { textResult } from "./mcp-stdio.js";
import { inspectPathData } from "./svg-path-analyze.js";
import { editPathElement, pathTarget } from "./svg-path-target.js";
import { parseSvg, serializeSvg } from "./svg-xml.js";
import type { OcInkscapeRuntime } from "./tools-doc.js";

const jsonResult = (payload: unknown): ToolResult => textResult(JSON.stringify(payload, null, 2));
function reqString(args: JsonObject, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Missing required string argument "${key}".`);
  return value;
}

export function createPathTools(runtime: OcInkscapeRuntime): ToolDefinition[] {
  const inspect: ToolDefinition = {
    name: "doc_path_inspect",
    description: "Parse a <path> into subpaths, commands, anchors and handles (path-local coordinates) with node count, open subpaths, screen winding (cw/ccw), self-intersections, micro slivers and bbox.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, targetId: { type: "string" } }, required: ["docId", "targetId"] },
    handler(args) {
      const docId = reqString(args, "docId"), targetId = reqString(args, "targetId");
      const target = pathTarget(parseSvg(runtime.store.readWorkingCopy(docId)), targetId);
      return jsonResult({
        docId, targetId, ...inspectPathData(target.attrs.d ?? ""),
        ...(target.attrs.transform ? { transform: target.attrs.transform } : {}),
        ...(target.attrs["inkscape:path-effect"] ? { livePathEffect: true } : {}),
      });
    },
  };
  const edit: ToolDefinition = {
    name: "doc_path_edit",
    description: "Atomically edit <path> nodes in path-local coordinates. edits (max 128, applied in order; subpath defaults to 0): move_node {node, x,y | dx,dy}, move_handle {node, handle: in|out, x,y | dx,dy}, insert_node {segment, t?}, delete_node {node}, set_node_type {node, type: smooth|cusp, retract?}, reverse_subpath, close_subpath, join_subpaths {other}, offset_path {distance} (mitered polygon offset; curves are sampled; positive grows closed shapes, moves open paths left of travel).",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, targetId: { type: "string" }, edits: { type: "array", items: { type: "object" }, minItems: 1, maxItems: 128 }, dryRun: { type: "boolean" }, label: { type: "string" } }, required: ["docId", "targetId", "edits"] },
    handler(args) {
      const docId = reqString(args, "docId"), targetId = reqString(args, "targetId"), svg = runtime.store.readWorkingCopy(docId);
      const root = parseSvg(svg), target = pathTarget(root, targetId);
      const result = editPathElement(root, target, args.edits as PathEdit[]);
      const changed = result.changed, dryRun = args.dryRun === true;
      let snapshotId: string | null = null;
      if (changed && !dryRun) {
        const session = runtime.store.writeWorkingCopy(docId, serializeSvg(root), { label: typeof args.label === "string" ? args.label : "doc_path_edit" });
        snapshotId = session.snapshots[session.snapshots.length - 1]?.id ?? null;
      }
      const report = inspectPathData(result.d);
      return jsonResult({
        docId, targetId, changed, dryRun, snapshotId, d: result.d, nodeCount: report.nodeCount, subpathCount: report.subpathCount,
        openSubpaths: report.openSubpaths, windingOrder: report.windingOrder, bbox: report.bbox, selfIntersections: report.selfIntersections.count,
      });
    },
  };
  return [inspect, edit];
}
