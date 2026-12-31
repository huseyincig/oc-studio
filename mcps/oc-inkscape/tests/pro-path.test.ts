import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { findById, parseSvg } from "../src/svg-xml";
import { inspectPathData } from "../src/svg-path-analyze";
import { editPathData } from "../src/svg-path-edit";
import { computePathBounds } from "../src/svg-path-bounds";
import { callTool, cleanupTempDirs, createProHarness, data, newDoc, SVG_HEAD } from "./pro-harness";

afterEach(cleanupTempDirs);
const SQUARE = "M 0 0 H 10 V 10 H 0 Z";

describe("inspectPathData", () => {
  it("parses commands, anchors and handles with winding and bbox", () => {
    const report = inspectPathData("M 0 0 C 0 -5 10 -5 10 0 l 0 10 z M 20 20 L 30 20");
    expect(report).toMatchObject({ nodeCount: 5, subpathCount: 2, openSubpaths: 1 });
    expect(report.subpaths[0].nodes[0]).toMatchObject({ x: 0, y: 0, out: { x: 0, y: -5 } });
    expect(report.subpaths[0].nodes[1]).toMatchObject({ x: 10, y: 0, in: { x: 10, y: -5 } });
    expect(report.commands.map((c) => c.command).join("")).toBe("MCLZML");
  });
  it("reports screen winding order", () => {
    expect(inspectPathData(SQUARE).windingOrder).toBe("cw");
    expect(inspectPathData("M 0 0 V 10 H 10 V 0 Z").windingOrder).toBe("ccw");
    expect(inspectPathData(SQUARE).bbox).toEqual({ x: 0, y: 0, width: 10, height: 10 });
  });
  it("finds self-intersections and micro slivers", () => {
    expect(inspectPathData(SQUARE).selfIntersections.count).toBe(0);
    expect(inspectPathData("M 0 0 L 10 10 L 10 0 L 0 10 Z").selfIntersections).toMatchObject({ count: 1, points: [{ x: 5, y: 5 }] });
    expect(inspectPathData("M 0 0 L 10 0 L 10.01 0 L 10 10 Z").microSlivers).toHaveLength(1);
  });
  it("handles arcs, quadratics and rejects malformed data", () => {
    const arc = inspectPathData("M 0 0 A 10 10 0 0 1 20 0 Q 25 10 30 0 T 40 0");
    expect(arc.bbox.y).toBeCloseTo(-10, 2);
    expect(() => inspectPathData("M 0 0 L 10")).toThrow(/path data/i);
  });
});

describe("editPathData", () => {
  const nodes = (d: string) => inspectPathData(d).subpaths[0].nodes.map((n) => [n.x, n.y]);
  it("moves nodes with their handles, and moves single handles", () => {
    const moved = editPathData("M 0 0 C 2 -2 8 -2 10 0", [{ op: "move_node", node: 1, dx: 5, dy: 5 }]);
    expect(moved.d).toBe("M 0 0 C 2 -2 13 3 15 5");
    expect(editPathData("M 0 0 C 2 -2 8 -2 10 0", [{ op: "move_handle", node: 0, handle: "out", x: 4, y: -4 }]).d).toBe("M 0 0 C 4 -4 8 -2 10 0");
  });
  it("inserts and deletes nodes", () => {
    expect(nodes(editPathData(SQUARE, [{ op: "insert_node", segment: 0, t: 0.5 }]).d)).toEqual([[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]]);
    expect(nodes(editPathData(SQUARE, [{ op: "delete_node", node: 1 }]).d)).toEqual([[0, 0], [10, 10], [0, 10]]);
    expect(() => editPathData("M 0 0 L 1 1", [{ op: "delete_node", node: 0 }])).toThrow(/two nodes/i);
    expect(() => editPathData(SQUARE, [{ op: "move_node", node: 9, x: 0, y: 0 }])).toThrow(/out of range/);
  });
  it("splits a cubic without changing its shape", () => {
    const d = "M 0 0 C 0 -10 10 -10 10 0";
    expect(computePathBounds(editPathData(d, [{ op: "insert_node", segment: 0, t: 0.3 }]).d)).toEqual(computePathBounds(d));
  });
  it("sets smooth and cusp node types", () => {
    const smooth = editPathData("M 0 0 L 10 0 L 20 10", [{ op: "set_node_type", node: 1, type: "smooth" }]);
    const node = inspectPathData(smooth.d).subpaths[0].nodes[1];
    expect(node.type).toBe("smooth");
    expect((node.out!.x - 10) * (node.in!.y - 0) - (node.out!.y - 0) * (node.in!.x - 10)).toBeCloseTo(0, 1);
    expect(editPathData(smooth.d, [{ op: "set_node_type", node: 1, type: "cusp" }]).nodeTypes[1]).toBe("c");
    expect(editPathData(smooth.d, [{ op: "set_node_type", node: 1, type: "cusp", retract: true }]).d).toContain("10 0");
  });
  it("reverses, closes and joins subpaths", () => {
    expect(inspectPathData(editPathData(SQUARE, [{ op: "reverse_subpath" }]).d).windingOrder).toBe("ccw");
    expect(editPathData("M 0 0 L 10 0 L 10 10", [{ op: "close_subpath" }]).d).toBe("M 0 0 L 10 0 L 10 10 Z");
    expect(editPathData("M 0 0 L 10 0 M 20 0 L 30 0", [{ op: "join_subpaths", subpath: 0, other: 1 }]).d).toBe("M 0 0 L 10 0 L 20 0 L 30 0");
  });
  it("offsets closed polygons outward or inward regardless of winding", () => {
    for (const d of [SQUARE, "M 0 0 V 10 H 10 V 0 Z"]) {
      expect(computePathBounds(editPathData(d, [{ op: "offset_path", distance: 2 }]).d)).toEqual({ x: -2, y: -2, width: 14, height: 14 });
      expect(computePathBounds(editPathData(d, [{ op: "offset_path", distance: -2 }]).d)).toEqual({ x: 2, y: 2, width: 6, height: 6 });
    }
    expect(() => editPathData(SQUARE, [{ op: "offset_path", distance: -20 }])).toThrow(/collapse/i);
  });
  it("shrinks holes when the outline grows, and offsets open paths to the travel-left side", () => {
    const ring = editPathData("M 0 0 H 30 V 30 H 0 Z M 10 10 H 20 V 20 H 10 Z", [{ op: "offset_path", distance: 2 }]);
    expect(inspectPathData(ring.d).subpaths[1].bbox).toEqual({ x: 12, y: 12, width: 6, height: 6 });
    expect(editPathData("M 0 0 L 10 0", [{ op: "offset_path", distance: 3 }]).d).toBe("M 0 -3 L 10 -3");
  });
});

describe("doc_path_inspect / doc_path_edit", () => {
  it("inspects and edits a path with snapshots, and protects LPE paths", async () => {
    const { server } = createProHarness();
    const { docId, workingPath } = await newDoc(server, `${SVG_HEAD}<path id="p" sodipodi:type="star" d="${SQUARE}"/><rect id="r" width="2" height="2"/></svg>`);
    expect(data(await callTool(server, "doc_path_inspect", { docId, targetId: "p" }))).toMatchObject({ nodeCount: 4, windingOrder: "cw" });
    const edited = data(await callTool(server, "doc_path_edit", { docId, targetId: "p", edits: [{ op: "move_node", node: 2, x: 20, y: 20 }] }));
    expect(edited).toMatchObject({ changed: true });
    expect(edited.snapshotId).toBeTruthy();
    const path = findById(parseSvg(readFileSync(workingPath, "utf8")), "p")!;
    expect(path.attrs.d).toContain("20 20");
    expect(path.attrs["sodipodi:type"]).toBeUndefined();
    expect((await callTool(server, "doc_path_inspect", { docId, targetId: "r" })).isError).toBe(true);
    data(await callTool(server, "doc_lpe", { docId, targetId: "p", lpe: "roughen" }));
    expect((await callTool(server, "doc_path_edit", { docId, targetId: "p", edits: [{ op: "reverse_subpath" }] })).isError).toBe(true);
  });
});
