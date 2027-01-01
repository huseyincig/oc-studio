import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { publishStaged } from "../src/export-pages";
import { createOcInkscapeServer, type InkscapeCommandInvocation } from "../src/index";
import { findById, getEffectiveStyle, parseSvg, queryNodes, serializeSvg } from "../src/svg-xml";
import { applyEditBatch } from "../src/svg-edit";
import { listPages } from "../src/svg-pages";
import type { EditOp } from "../src/types";
import { callTool, cleanupTempDirs, createProHarness, data, makeTempDir, MOCK_BINARY, newDoc, pngBuffer, SVG_HEAD, textOf } from "./pro-harness";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, linkSync: vi.fn(actual.linkSync) };
});

afterEach(cleanupTempDirs);
const base = `${SVG_HEAD}<defs/><rect id="a" x="10" y="20" width="100" height="60"/></svg>`;
const run = (ops: unknown[], svg = base) => { const result = applyEditBatch(svg, ops as EditOp[]); return { ...result, root: parseSvg(result.svg) }; };
const grid = [["#f00", "#00ff00", "blue"], ["white", "rgb(1, 2, 3)", { color: "#000", opacity: 0.5 }]];
const mesh = { op: "create_mesh_gradient", id: "m", rows: 1, cols: 2, colors: grid };

describe("create_mesh_gradient", () => {
  it("writes SVG 2 rows, patches and stops inside defs and applies the fill", () => {
    const { root, opResults } = run([{ ...mesh, applyTo: "a" }]);
    const node = findById(root, "m")!;
    expect(node.name).toBe("meshgradient");
    expect(node.parent!.name).toBe("defs");
    expect(node.attrs).toMatchObject({ x: "10", y: "20", gradientUnits: "userSpaceOnUse" });
    const rows = node.children, patches = rows.flatMap((row) => row.children);
    expect(rows.map((row) => row.name)).toEqual(["meshrow"]);
    expect(patches.map((patch) => [patch.name, patch.children.length])).toEqual([["meshpatch", 4], ["meshpatch", 3]]);
    expect(patches[0].children.map((stop) => stop.attrs.path)).toEqual(["l 50,0", "l 0,60", "l -50,0", "l 0,-60"]);
    expect(patches[0].children.map((stop) => stop.attrs.style)).toEqual([
      "stop-color: #f00; stop-opacity: 1", "stop-color: #00ff00; stop-opacity: 1", "stop-color: rgb(1, 2, 3); stop-opacity: 1", "stop-color: white; stop-opacity: 1",
    ]);
    // Second patch: top, right, bottom; the left edge is shared with the first patch.
    expect(patches[1].children.map((stop) => stop.attrs.path)).toEqual(["l 50,0", "l 0,60", "l -50,0"]);
    expect(patches[1].children[2].attrs.style).toBe("stop-color: #000; stop-opacity: 0.5");
    expect(getEffectiveStyle(findById(root, "a")!, "fill")).toBe("url(#m)");
    expect(opResults[0]).toMatchObject({ id: "m", created: ["m"], modified: ["a"], data: { paint: "url(#m)" } });
  });
  it("omits shared top edges below the first row and resolves $n references", () => {
    const colors = Array.from({ length: 3 }, () => ["#111", "#222", "#333"]);
    const { root, opResults } = run([
      { op: "create_mesh_gradient", rows: 2, cols: 2, colors, x: 0, y: 0, width: 40, height: 20 },
      { op: "update_style", targetId: "a", style: { fill: "url(#$0)" } },
    ]);
    const node = findById(root, opResults[0].id!)!;
    expect(node.children.map((row) => row.children.map((patch) => patch.children.length))).toEqual([[4, 3], [3, 2]]);
    expect(node.children[1].children[0].children.map((stop) => stop.attrs.path)).toEqual(["l 0,10", "l -20,0", "l 0,-10"]);
    expect(node.children[1].children[1].children.map((stop) => stop.attrs.path)).toEqual(["l 0,10", "l -20,0"]);
    expect(getEffectiveStyle(findById(root, "a")!, "fill")).toBe(`url(#${opResults[0].id})`);
  });
  it("defaults to the canvas, or to the unit box for objectBoundingBox", () => {
    expect(findById(run([mesh]).root, "m")!.attrs).toMatchObject({ x: "0", y: "0" });
    expect(queryNodes(findById(run([mesh]).root, "m")!, "stop")[0].attrs.path).toBe("l 100,0");
    const boxed = findById(run([{ ...mesh, gradientUnits: "objectBoundingBox" }]).root, "m")!;
    expect(queryNodes(boxed, "stop")[0].attrs.path).toBe("l 0.5,0");
  });
  it("survives pruneDefs and a serialize round trip when applied", () => {
    const { svg } = applyEditBatch(base, [{ ...mesh, applyTo: "a" }] as EditOp[], { pruneDefs: true });
    expect(findById(parseSvg(serializeSvg(parseSvg(svg))), "m")).not.toBeNull();
  });
  const stopStyleOf = (entry: unknown) => queryNodes(findById(run([{ ...mesh, cols: 1, colors: [[entry, "red"], ["red", "red"]] }]).root, "m")!, "stop")[0].attrs.style;
  it.each([
    ["transparent", "#000000", "0"],
    [{ color: "Transparent", opacity: 0.8 }, "#000000", "0"],
    ["rgba(10, 20, 30, 0.25)", "rgb(10, 20, 30)", "0.25"],
    [{ color: "rgba(10,20,30,50%)", opacity: 0.5 }, "rgb(10, 20, 30)", "0.25"],
    ["rgb(10 20 30 / 40%)", "rgb(10, 20, 30)", "0.4"],
    ["rgb(10 20 30)", "rgb(10, 20, 30)", "1"],
    ["rgb(100%, 0%, 50%)", "rgb(255, 0, 128)", "1"],
    ["rgba(300, 0, 0, 2)", "rgb(255, 0, 0)", "1"],
    ["rgba(1, 2, 3, -1)", "rgb(1, 2, 3)", "0"],
    ["hsla(120, 50%, 25%, .5)", "hsl(120, 50%, 25%)", "0.5"],
    [{ color: "hsl(480deg 50% 25% / 0.5)", opacity: 0.5 }, "hsl(120, 50%, 25%)", "0.25"],
  ])("writes %j as an opaque stop-color with the alpha in stop-opacity", (entry, color, opacity) => {
    expect(stopStyleOf(entry)).toBe(`stop-color: ${color}; stop-opacity: ${opacity}`);
  });
  it.each(["rgb(1, 2)", "rgb(1 2 3 0.5)", "rgb(1, 2 3)", "rgb(1.2.3, 0, 0)", "rgb(1deg, 2, 3)", "hsl(0, 50%, 50%, )"])("rejects malformed %s", (color) => {
    expect(() => stopStyleOf(color)).toThrow(/color/);
  });
  it.each([
    [{ rows: 0 }, /rows/], [{ cols: 1.5 }, /cols/], [{ rows: 17 }, /rows/], [{ rows: 2 }, /colors/], [{ cols: 1 }, /colors/],
    [{ colors: "red" }, /colors/], [{ colors: [grid[0], grid[1].slice(1)] }, /colors/],
    [{ colors: [grid[0], ["white", "banana", "red"]] }, /color/], [{ colors: [grid[0], ["white", "url(#a)", "red"]] }, /color/],
    [{ colors: [grid[0], ["white", "#12345", "red"]] }, /color/], [{ colors: [grid[0], ["white", "red;fill:blue", "red"]] }, /color/],
    [{ colors: [grid[0], ["white", { color: "red", opacity: 2 }, "red"]] }, /opacity/],
    [{ width: -1 }, /width/], [{ height: 0 }, /height/], [{ x: "1" }, /x/], [{ gradientUnits: "px" }, /gradientUnits/],
    [{ applyTo: "nope" }, /not found/], [{ id: "a" }, /already exists/],
  ])("rejects %j", (patch, message) => {
    expect(() => run([{ ...mesh, ...patch }])).toThrow(message);
  });
});

const threePages = () => run([
  { op: "add_page", id: "p2", width: 300, height: 100, label: "Two" }, { op: "add_page", id: "p3", width: 50, height: 60 },
  { op: "create_guide", id: "g", orientation: "vertical", x: 250, y: 30 },
]).svg;

describe("reorder_page", () => {
  it("moves a later page without touching the viewport", () => {
    const { root, modified } = run([{ op: "reorder_page", fromPage: 3, toPage: 2 }], threePages());
    expect(listPages(root).map((page) => page.id)).toEqual(["page-1", "p3", "p2"]);
    expect(root.attrs.viewBox).toBe("0 0 200 200");
    expect(modified).toEqual(["p3"]);
    expect(queryNodes(root, "sodipodi:guide")).toHaveLength(1);
  });
  it("syncs the root viewport and keeps guides in place when page 1 changes", () => {
    const { root } = run([{ op: "reorder_page", fromPage: 2, toPage: 1 }], threePages());
    expect(listPages(root).map((page) => page.id)).toEqual(["p2", "page-1", "p3"]);
    expect(root.attrs).toMatchObject({ width: "300", height: "100", viewBox: "220 0 300 100" });
    expect(findById(root, "g")!.attrs.position).toBe("30,70");
    expect(listPages(root)[1]).toMatchObject({ x: 0, width: 200 });
  });
  const pageXml = (root: ReturnType<typeof parseSvg>) => queryNodes(root, "inkscape:page").map(({ attrs }) => [attrs.id, attrs.x, attrs.y]);
  const canvas = (root: ReturnType<typeof parseSvg>) => listPages(root).map(({ id, x, y }) => [id, x, y]);
  const swap = { op: "reorder_page", fromPage: 2, toPage: 1 };
  it("stores page positions relative to the viewBox, as Inkscape 1.4 reads them", () => {
    const { root } = run([swap], threePages());
    expect(root.attrs.viewBox).toBe("220 0 300 100");
    expect(pageXml(root)).toEqual([["p2", "0", "0"], ["page-1", "-220", "0"], ["p3", "320", "0"]]);
    expect(canvas(root)).toEqual([["p2", 220, 0], ["page-1", 0, 0], ["p3", 540, 0]]);
  });
  it("restores the original viewport and positions when reordered back", () => {
    const { root } = run([swap], run([swap], threePages()).svg);
    expect(root.attrs).toMatchObject({ width: "200", height: "200", viewBox: "0 0 200 200" });
    expect(pageXml(root)).toEqual([["page-1", "0", "0"], ["p2", "220", "0"], ["p3", "540", "0"]]);
  });
  it("reanchors every page when resize_page moves page 1", () => {
    const { root } = run([{ op: "resize_page", pageId: "page-1", x: 30, y: -10 }], threePages());
    expect(root.attrs.viewBox).toBe("30 -10 200 200");
    expect(pageXml(root)).toEqual([["page-1", "0", "0"], ["p2", "190", "10"], ["p3", "510", "10"]]);
    expect(canvas(root)).toEqual([["page-1", 30, -10], ["p2", 220, 0], ["p3", 540, 0]]);
  });
  it("takes canvas coordinates in add_page and resize_page under an offset viewBox", () => {
    const offset = base.replace('viewBox="0 0 200 200"', 'viewBox="50 40 200 200"');
    const { root } = run([{ op: "add_page", id: "p2" }, { op: "resize_page", pageId: "p2", y: 100 }], offset);
    expect(pageXml(root)).toEqual([["page-1", "0", "0"], ["p2", "220", "60"]]);
    expect(canvas(root)).toEqual([["page-1", 50, 40], ["p2", 270, 100]]);
  });
  it("reports no change when the position is the same", () => {
    expect(run([{ op: "reorder_page", fromPage: 2, toPage: 2 }], threePages()).changed).toBe(false);
  });
  it.each([[0, 1], [4, 1], [1, 4], [1, 0], [1.5, 1], [undefined, 1], [1, "2"]])("rejects fromPage %s toPage %s", (fromPage, toPage) => {
    expect(() => run([{ op: "reorder_page", fromPage, toPage }], threePages())).toThrow(/fromPage|toPage/);
  });
  it("rejects documents without pages", () => {
    expect(() => run([{ op: "reorder_page", fromPage: 1, toPage: 1 }])).toThrow(/no pages/);
  });
});

/** Writes a PNG per export; `failPage` makes that page's Inkscape run fail. */
function pageHarness(failPage?: number) {
  const workspaceRoot = makeTempDir(), calls: InkscapeCommandInvocation[] = [];
  const runner = (invocation: InkscapeCommandInvocation) => {
    const { args } = invocation, output = args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length);
    if (!output) return { exitCode: 0, stdout: "", stderr: "" };
    calls.push(invocation);
    if (failPage !== undefined && args.includes(`--export-page=${failPage}`)) return { exitCode: 1, stdout: "", stderr: "boom" };
    writeFileSync(output, pngBuffer(16, 16));
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server } = createOcInkscapeServer({ workspaceRoot, binary: MOCK_BINARY, runner, fontDirs: [] });
  return { workspaceRoot, calls, server };
}
async function pagedDoc(failPage?: number) {
  const harness = pageHarness(failPage), { docId } = await newDoc(harness.server, threePages());
  const exportPages = (args: Record<string, unknown> = {}) => callTool(harness.server, "doc_export", { docId, profile: "pages_png", outputDir: "out", ...args });
  return { ...harness, docId, exportPages, out: path.join(harness.workspaceRoot, "out") };
}

describe("pages_png", () => {
  it("exports every page to the default pattern and verifies each PNG", async () => {
    const { exportPages, calls, out } = await pagedDoc();
    const result = data(await exportPages());
    expect(result).toMatchObject({ ok: true, format: "png", profile: "pages_png", count: 3 });
    expect(result.outputs.map((entry: any) => [entry.page, entry.relativePath, entry.width])).toEqual([[1, "out/page-1.png", 16], [2, "out/page-2.png", 16], [3, "out/page-3.png", 16]]);
    expect(result.files).toEqual(result.outputs.map((entry: any) => entry.outputPath));
    expect(calls.map((call) => call.args.find((arg) => arg.startsWith("--export-page=")))).toEqual(["--export-page=1", "--export-page=2", "--export-page=3"]);
    expect(readdirSync(out).sort()).toEqual(["page-1.png", "page-2.png", "page-3.png"]);
  });
  it("honors a custom pattern", async () => {
    const { exportPages, out } = await pagedDoc();
    data(await exportPages({ pattern: "slide_{page}.png" }));
    expect(readdirSync(out).sort()).toEqual(["slide_1.png", "slide_2.png", "slide_3.png"]);
  });
  it("refuses to overwrite before rendering, and replaces with overwrite", async () => {
    const { exportPages, calls, out } = await pagedDoc();
    mkdirSync(out);
    writeFileSync(path.join(out, "page-2.png"), "keep");
    const refused = await exportPages();
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/overwrite/);
    expect(calls).toHaveLength(0);
    expect(readdirSync(out)).toEqual(["page-2.png"]);
    data(await exportPages({ overwrite: true }));
    expect(readFileSync(path.join(out, "page-2.png")).length).toBeGreaterThan(4);
  });
  /** Publishes two pages; `race` creates the second target after every pre-publish check. */
  const publish = (overwrite: boolean, race: boolean) => {
    const dir = makeTempDir(), targets = ["a.png", "b.png"].map((name) => path.join(dir, name));
    const done = publishStaged(targets, async (_index, staged) => writeFileSync(staged, "new"), () => { if (race) writeFileSync(targets[1], "racer"); }, overwrite);
    return { dir, targets, done };
  };
  it("never replaces a target that appears before publication without overwrite", async () => {
    const { dir, targets, done } = publish(false, true);
    await expect(done).rejects.toThrow(/overwrite/);
    expect(readdirSync(dir)).toEqual(["b.png"]);
    expect(readFileSync(targets[1], "utf8")).toBe("racer");
  });
  it.each(["EXDEV", "EPERM"])("falls back to an exclusive copy when hard links fail with %s", async (code) => {
    const fail = () => { throw Object.assign(new Error(code), { code }); };
    vi.mocked(linkSync).mockImplementationOnce(fail).mockImplementationOnce(fail);
    const { dir, targets, done } = publish(false, true);
    await expect(done).rejects.toThrow(/overwrite/);
    expect(readdirSync(dir)).toEqual(["b.png"]);
    expect(readFileSync(targets[1], "utf8")).toBe("racer");
    vi.mocked(linkSync).mockImplementationOnce(fail).mockImplementationOnce(fail);
    const clean = publish(false, false);
    await clean.done;
    expect(readdirSync(clean.dir).sort()).toEqual(["a.png", "b.png"]);
    expect(readFileSync(clean.targets[1], "utf8")).toBe("new");
  });
  it("publishes nothing and keeps existing files when a later page fails", async () => {
    const { exportPages, out } = await pagedDoc(3);
    mkdirSync(out);
    writeFileSync(path.join(out, "page-1.png"), "keep");
    expect((await exportPages({ overwrite: true })).isError).toBe(true);
    expect(readdirSync(out)).toEqual(["page-1.png"]);
    expect(readFileSync(path.join(out, "page-1.png"), "utf8")).toBe("keep");
  });
  it("exports a document without pages as page 1", async () => {
    const { server, calls, workspaceRoot } = pageHarness();
    const { docId } = await newDoc(server, base);
    const result = data(await callTool(server, "doc_export", { docId, profile: "pages_png", outputDir: "one" }));
    expect(result.count).toBe(1);
    expect(existsSync(path.join(workspaceRoot, "one/page-1.png"))).toBe(true);
    expect(calls[0].args).toContain("--export-area-page");
    expect(calls[0].args.some((arg) => arg.startsWith("--export-page="))).toBe(false);
  });
  it.each([
    { outputDir: "../escape" }, { outputDir: "link" }, { outputDir: ".git" }, { outputDir: ".oc-inkscape/sessions" },
    { pattern: "../page-{page}.png" }, { pattern: "sub/page-{page}.png" }, { pattern: "sub\\page-{page}.png" }, { pattern: "page.png" },
    { pattern: "page-{page}.jpg" }, { page: 2 }, { area: "drawing" }, { objectId: "a" }, { outputDir: undefined, outputPath: "x/file.png" },
  ])("rejects %j without rendering", async (args) => {
    const { exportPages, calls, workspaceRoot } = await pagedDoc();
    const outside = makeTempDir();
    symlinkSync(outside, path.join(workspaceRoot, "link"));
    expect((await exportPages(args)).isError).toBe(true);
    expect(calls).toHaveLength(0);
    expect(readdirSync(outside)).toEqual([]);
  });
  it("is listed in the tool schema", () => {
    const { server } = createProHarness();
    return server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }).then((response: any) => {
      const schema = response.result.tools.find((tool: any) => tool.name === "doc_export").inputSchema;
      expect(schema.properties.profile.enum).toContain("pages_png");
    });
  });
});
