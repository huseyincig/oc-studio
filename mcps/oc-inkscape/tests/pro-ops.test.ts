import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { findById, getEffectiveStyle, parseSvg, queryNodes } from "../src/svg-xml";
import { applyEditBatch } from "../src/svg-edit";
import { auditSvgDocument } from "../src/svg-audit";
import type { EditOp } from "../src/types";
import { callTool, cleanupTempDirs, createProHarness, data, makeTempDir, newDoc, pngBuffer, SVG_HEAD } from "./pro-harness";

afterEach(cleanupTempDirs);
const base = `${SVG_HEAD}<defs/><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="a" x="0" y="0" width="20" height="20"/><rect id="b" x="50" y="60" width="10" height="10"/></g></svg>`;
const run = (ops: unknown[], svg = base) => { const result = applyEditBatch(svg, ops as EditOp[]); return { ...result, root: parseSvg(result.svg) }; };

describe("place_image", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x1e, 0x00, 0x28, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  const webp = (() => { const b = Buffer.alloc(30); b.write("RIFF", 0); b.writeUInt32LE(22, 4); b.write("WEBPVP8X", 8); b.writeUInt32LE(10, 16); b.writeUIntLE(63, 24, 3); b.writeUIntLE(47, 27, 3); return b; })();

  it.each([["a.png", pngBuffer(12, 8), "image/png", 12, 8], ["a.jpg", jpeg, "image/jpeg", 40, 30], ["a.webp", webp, "image/webp", 64, 48]] as const)(
    "embeds %s and returns natural dimensions", async (name, bytes, mime, width, height) => {
      const { server, workspaceRoot } = createProHarness();
      writeFileSync(path.join(workspaceRoot, name), bytes);
      const { docId, workingPath } = await newDoc(server);
      const result = data(await callTool(server, "doc_edit_batch", { docId, ops: [{ op: "place_image", filePath: name, id: "photo", x: 5, y: 6, width: width * 2 }] }));
      expect(result.opResults[0].data).toMatchObject({ naturalWidth: width, naturalHeight: height, mimeType: mime });
      const image = findById(parseSvg(readFileSync(workingPath, "utf8")), "photo")!;
      expect(image.attrs).toMatchObject({ x: "5", y: "6", width: String(width * 2), height: String(height * 2), preserveAspectRatio: "xMidYMid meet" });
      expect(image.attrs.href).toBe(`data:${mime};base64,${bytes.toString("base64")}`);
    });

  it("accepts files up to 4 MiB and rejects larger, foreign, escaping or non-image files", async () => {
    const { server, workspaceRoot } = createProHarness();
    const outside = makeTempDir();
    writeFileSync(path.join(outside, "secret.png"), pngBuffer(2, 2));
    symlinkSync(path.join(outside, "secret.png"), path.join(workspaceRoot, "link.png"));
    mkdirSync(path.join(workspaceRoot, "img"));
    const sized = (size: number) => Buffer.concat([pngBuffer(2, 2), Buffer.alloc(size - pngBuffer(2, 2).length)]);
    writeFileSync(path.join(workspaceRoot, "img/max.png"), sized(4 * 1024 * 1024));
    writeFileSync(path.join(workspaceRoot, "img/big.png"), sized(4 * 1024 * 1024 + 1));
    writeFileSync(path.join(workspaceRoot, "img/fake.png"), "<svg/>");
    const { docId } = await newDoc(server);
    const place = async (filePath: string) => callTool(server, "doc_edit_batch", { docId, ops: [{ op: "place_image", filePath }] });
    expect((await place("img/max.png")).isError).toBeUndefined();
    for (const bad of ["img/big.png", "img/fake.png", "link.png", "../secret.png", path.join(outside, "secret.png")]) expect((await place(bad)).isError, bad).toBe(true);
  });
});

describe("organic ops", () => {
  it("writes fillRule, clipRule, spreadMethod and width/height on symbol clones", () => {
    const { root } = run([
      { op: "create_shape", shape: "path", id: "p", d: "M0 0H9V9Z", fillRule: "evenodd", clipRule: "evenodd" },
      { op: "create_gradient", id: "g", type: "linear", spreadMethod: "reflect", stops: [{ offset: 0, color: "#000" }] },
      { op: "create_symbol", id: "sym", sourceIds: ["a"], viewBox: "0 0 20 20" },
      { op: "create_clone", id: "c", sourceId: "sym", x: 100, y: 100, width: 40, height: 40 },
    ]);
    expect(getEffectiveStyle(findById(root, "p")!, "fill-rule")).toBe("evenodd");
    expect(getEffectiveStyle(findById(root, "p")!, "clip-rule")).toBe("evenodd");
    expect(findById(root, "g")!.attrs.spreadMethod).toBe("reflect");
    expect(findById(root, "sym")!.parent!.name).toBe("defs");
    expect(findById(root, "c")!.attrs).toMatchObject({ width: "40", height: "40" });
    expect(findById(root, "c")!.parent!.attrs.id).toBe("layer-02-artwork");
  });
  it.each(["fracture", "flatten", "split"])("runs the Inkscape 1.4 %s action", async (op) => {
    const { server, calls } = createProHarness();
    const { docId } = await newDoc(server, base);
    data(await callTool(server, "doc_path_ops", { docId, op, targetIds: ["a", "b"] }));
    expect(calls.at(-1)!.args.find((arg) => arg.startsWith("--actions="))).toBe(`--actions=select-by-id:a,b;object-to-path;path-${op}`);
  });
  it("supports flowed text and textLength", () => {
    const { root, svg } = run([
      { op: "create_text", id: "flow", text: "Long body copy", shapeInside: "a" },
      { op: "create_text", id: "fit", text: "Fit", x: 1, y: 2, textLength: 80, lengthAdjust: "spacingAndGlyphs" },
    ]);
    expect(getEffectiveStyle(findById(root, "flow")!, "shape-inside")).toBe("url(#a)");
    expect(findById(root, "fit")!.attrs).toMatchObject({ textLength: "80", lengthAdjust: "spacingAndGlyphs" });
    const boxed = svg.replace('width="20" height="20"', 'width="180" height="180"');
    expect(auditSvgDocument({ svgXml: boxed }).issues.filter((i) => i.code === "text_overflow" && i.elementId === "flow")).toHaveLength(0);
    expect(() => run([{ op: "create_text", text: "x", shapeInside: "nope" }])).toThrow(/not found/);
  });
});

describe("technical ops", () => {
  it.each([["top", "matrix(0.86603 0.5 -0.86603 0.5 0 0)"], ["left", "matrix(0.86603 0.5 0 1 0 0)"], ["right", "matrix(0.86603 -0.5 0 1 0 0)"]])(
    "projects onto the isometric %s plane about an origin", (plane, matrix) => {
      const { root } = run([{ op: "project_isometric", targetId: "a", plane, origin: { x: 0, y: 0 } }]);
      expect(findById(root, "a")!.attrs.transform).toBe(matrix);
    });
  it("projects in root space when the parent is transformed", () => {
    const svg = base.replace('inkscape:label="02-artwork"', 'inkscape:label="02-artwork" transform="translate(10 0)"');
    const { root } = run([{ op: "project_isometric", targetId: "a", plane: "left", origin: { x: 10, y: 0 } }], svg);
    expect(findById(root, "a")!.attrs.transform).toBe("matrix(0.86603 0.5 0 1 0 0)");
  });
  it("creates a dimension with extension lines, arrows and a measured label", () => {
    const { root } = run([{ op: "create_dimension", id: "dim", from: { x: 10, y: 100 }, to: { x: 40, y: 140 }, offset: 20 }]);
    const group = findById(root, "dim")!;
    expect(queryNodes(group, "line")).toHaveLength(3);
    expect(queryNodes(root, "marker")).toHaveLength(1);
    expect(queryNodes(group, "text")[0].children[0].text).toBe("50");
    expect(queryNodes(group, "line")[2].attrs).toMatchObject({ x1: "-6", y1: "112", x2: "24", y2: "152" });
    expect(() => run([{ op: "create_dimension", from: { x: 1, y: 1 }, to: { x: 1, y: 1 } }])).toThrow(/distinct/);
  });
  it("creates a callout and a persistent guide", () => {
    const { root } = run([
      { op: "create_callout", id: "note", anchor: { x: 100, y: 100 }, label: { x: 40, y: 40 }, text: "Valve" },
      { op: "create_guide", id: "g1", orientation: "horizontal", y: 50, label: "baseline" },
      { op: "create_guide", id: "g2", orientation: "vertical", x: 30 },
    ]);
    const note = findById(root, "note")!;
    expect(queryNodes(note, "circle")[0].attrs).toMatchObject({ cx: "100", cy: "100" });
    expect(queryNodes(note, "polyline")).toHaveLength(1);
    expect(getEffectiveStyle(queryNodes(note, "text")[0], "text-anchor")).toBe("end");
    expect(findById(root, "g1")!.parent!.name).toBe("sodipodi:namedview");
    expect(findById(root, "g1")!.attrs).toMatchObject({ position: "0,150", orientation: "0,1", "inkscape:label": "baseline" });
    expect(findById(root, "g2")!.attrs).toMatchObject({ position: "30,200", orientation: "1,0" });
  });
  it("measures gaps, distance and angle between two elements", async () => {
    const { server } = createProHarness();
    const { docId } = await newDoc(server, base);
    const result = data(await callTool(server, "doc_inspect", { docId, measure: ["a", "b"] }));
    expect(result.measurement).toMatchObject({ dx: 45, dy: 55, horizontalGap: 30, verticalGap: 40, edgeDistance: 50, geometrySource: "analytical" });
    expect(result.measurement.centerDistance).toBeCloseTo(71.063, 2);
    expect(result.measurement.angleDeg).toBeCloseTo(50.711, 2);
    expect((await callTool(server, "doc_inspect", { docId, measure: ["a", "zz"] })).isError).toBe(true);
  });
});

describe("multi-page identity and print export", () => {
  it("adds, resizes, deletes and lists pages", async () => {
    const { server, workingPath } = { ...createProHarness(), workingPath: "" };
    const doc = await newDoc(server, base);
    data(await callTool(server, "doc_edit_batch", { docId: doc.docId, ops: [{ op: "add_page", id: "card-back", label: "Back", margin: 8 }, { op: "add_page", id: "extra", width: 50, height: 60 }] }));
    let pages = data(await callTool(server, "doc_inspect", { docId: doc.docId })).pages;
    expect(pages).toMatchObject([{ id: "page-1", x: 0, y: 0, width: 200, height: 200 }, { id: "card-back", x: 220, width: 200, label: "Back" }, { id: "extra", x: 440, width: 50, height: 60 }]);
    data(await callTool(server, "doc_edit_batch", { docId: doc.docId, ops: [{ op: "resize_page", pageId: "page-1", width: 300, height: 150 }, { op: "delete_page", pageId: "extra" }] }));
    pages = data(await callTool(server, "doc_inspect", { docId: doc.docId })).pages;
    expect(pages.map((p: { id: string }) => p.id)).toEqual(["page-1", "card-back"]);
    const root = parseSvg(readFileSync(doc.workingPath, "utf8"));
    expect(root.attrs).toMatchObject({ width: "300", height: "150", viewBox: "0 0 300 150" });
    expect((await callTool(server, "doc_edit_batch", { docId: doc.docId, ops: [{ op: "delete_page", pageId: "page-1" }] })).isError).toBe(true);
    void workingPath;
  });
  it("does not flag artwork on a second page as out of bounds", () => {
    const { svg } = run([{ op: "add_page", id: "p2" }, { op: "create_shape", shape: "rect", id: "back", x: 260, y: 40, width: 50, height: 50 }, { op: "create_text", id: "bt", text: "Back", x: 260, y: 150 }]);
    expect(auditSvgDocument({ svgXml: svg }).issues.filter((i) => ["back", "bt"].includes(i.elementId ?? ""))).toEqual([]);
  });
  it("passes Inkscape 1.4 export flags and warns when text survives outlining", async () => {
    const { server, calls } = createProHarness();
    const { docId } = await newDoc(server, `${SVG_HEAD}<text x="10" y="50">Hi</text></svg>`);
    data(await callTool(server, "doc_edit_batch", { docId, ops: [{ op: "add_page" }] }));
    data(await callTool(server, "doc_export", { docId, format: "png", page: 2, margin: 3, pngColorMode: "RGBA_16", pngAntialias: 3, ignoreFilters: true, outputPath: "o/a.png" }));
    expect(calls.at(-1)!.args).toEqual(expect.arrayContaining(["--export-page=2", "--export-margin=3", "--export-png-color-mode=RGBA_16", "--export-png-antialias=3", "--export-ignore-filters"]));
    const pdf = data(await callTool(server, "doc_export", { docId, format: "pdf", page: "all", pdfVersion: "1.5", textToPath: true, outputPath: "o/a.pdf" }));
    expect(calls.at(-1)!.args).toEqual(expect.arrayContaining(["--export-page=all", "--export-pdf-version=1.5"]));
    expect(pdf.warnings.join(" ")).toMatch(/font/i);
    const svg = data(await callTool(server, "doc_export", { docId, format: "plain-svg", textToPath: true, outputPath: "o/a.svg" }));
    expect(svg.warnings.join(" ")).toMatch(/1 <text>/);
    for (const bad of [{ format: "png", page: "all" }, { format: "pdf", pdfVersion: "2.0" }, { pngColorMode: "CMYK" }, { pngAntialias: 4 }, { margin: -1 }, { page: "1;x" }]) {
      expect((await callTool(server, "doc_export", { docId, outputPath: "o/bad", ...bad })).isError, JSON.stringify(bad)).toBe(true);
    }
  });
});

describe("proof previews", () => {
  const art = `${SVG_HEAD}<defs/><g id="layer-01-background" inkscape:groupmode="layer" inkscape:label="01-background"><rect id="background-rect" width="200" height="200" fill="#123456"/></g><g id="art" style="opacity:0.5"><path id="p" d="M 50 50 C 60 20 90 20 100 50 L 100 100 Z" style="fill:#ff0000;filter:url(#f)"/><rect id="line" x="1" y="1" width="9" height="9" fill="none" stroke="#00ff00"/></g></svg>`;
  const render = async (args: Record<string, unknown>) => {
    const harness = createProHarness();
    const { docId, workingPath } = await newDoc(harness.server, art);
    const before = readFileSync(workingPath, "utf8");
    const meta = data(await callTool(harness.server, "doc_render_preview", { docId, inlineImage: false, ...args }));
    expect(readFileSync(workingPath, "utf8")).toBe(before);
    return { ...harness, meta, root: parseSvg(harness.renderedSvgs.at(-1)!) };
  };
  it("silhouette fills everything black on white without a dark retry", async () => {
    const { root, calls, meta } = await render({ proofMode: "silhouette" });
    expect(getEffectiveStyle(findById(root, "p")!, "fill")).toBe("#000000");
    expect(getEffectiveStyle(findById(root, "p")!, "filter")).toBeUndefined();
    expect(getEffectiveStyle(findById(root, "art")!, "opacity")).toBeUndefined();
    expect(getEffectiveStyle(findById(root, "line")!, "stroke")).toBe("#000000");
    expect(getEffectiveStyle(findById(root, "line")!, "fill")).toBe("none");
    expect(getEffectiveStyle(findById(root, "layer-01-background")!, "display")).toBe("none");
    expect(calls.at(-1)!.args).toContain("--export-background=#ffffff");
    expect(meta.proofMode).toBe("silhouette");
  });
  it("wireframe draws anchors and Bezier handles", async () => {
    const { root } = await render({ proofMode: "wireframe" });
    expect(getEffectiveStyle(findById(root, "p")!, "fill")).toBe("none");
    expect(queryNodes(root, ".oc-anchor").length).toBeGreaterThanOrEqual(7);
    expect(queryNodes(root, ".oc-handle")).toHaveLength(2);
  });
  it("logo_sheet renders positive, reversed and true small-size proofs", async () => {
    const { root, calls, meta } = await render({ proofMode: "logo_sheet" });
    const sizes = queryNodes(root, ".oc-proof-size").map((n) => n.attrs["data-size"]);
    expect(sizes).toEqual(["16", "32", "64"]);
    expect(queryNodes(root, ".oc-proof-reversed")).toHaveLength(1);
    expect(calls.at(-1)!.args).toContain(`--export-width=${root.attrs.width}`);
    expect(meta.proofMode).toBe("logo_sheet");
  });
  it("places a reference side by side or as a translucent overlay", async () => {
    const run = async (referenceMode: string) => {
      const harness = createProHarness();
      writeFileSync(path.join(harness.workspaceRoot, "ref.png"), pngBuffer(4, 4));
      const { docId } = await newDoc(harness.server, art);
      data(await callTool(harness.server, "doc_render_preview", { docId, inlineImage: false, referencePath: "ref.png", referenceMode }));
      return parseSvg(harness.renderedSvgs.at(-1)!);
    };
    const side = await run("side_by_side");
    expect(Number(side.attrs.width)).toBeGreaterThan(400);
    expect(queryNodes(side, "image")).toHaveLength(1);
    const over = await run("overlay");
    expect(over.attrs.width).toBe("200");
    expect(getEffectiveStyle(queryNodes(over, "image")[0], "opacity")).toBe("0.5");
  });
});
