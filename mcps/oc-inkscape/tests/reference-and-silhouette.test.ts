import { afterEach, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { PNG_SIGNATURE } from "../src/png-inspect";
import { findById, parseSvg } from "../src/svg-xml";
import { auditSvgDocument } from "../src/svg-audit";
import { callTool, cleanupTempDirs, createProHarness, data, newDoc, pngBuffer, textOf, SVG_HEAD } from "./pro-harness";

afterEach(cleanupTempDirs);

type Pixel = [number, number, number, number];
function rgbaPng(width: number, height: number, pixel: (x: number, y: number) => Pixel): Buffer {
  const stride = width * 4 + 1, raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw.set(pixel(x, y), y * stride + 1 + x * 4);
  const chunk = (type: string, body: Buffer): Buffer => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0); out.write(type, 4, "ascii"); body.copy(out, 8);
    return out; // the decoder does not verify CRCs
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from(PNG_SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const inBox = (x: number, y: number) => x >= 10 && x < 30 && y >= 5 && y < 15;
const cutout = rgbaPng(40, 20, (x, y) => (inBox(x, y) || (x === 1 && y === 1) ? [200, 0, 0, 255] : [0, 0, 0, 0]));

describe("doc_render_preview regional reference", () => {
  async function render(args: Record<string, unknown>) {
    const harness = createProHarness();
    writeFileSync(path.join(harness.workspaceRoot, "ref.png"), pngBuffer(40, 20));
    const { docId } = await newDoc(harness.server, `${SVG_HEAD}<rect id="hero" x="10" y="10" width="40" height="40"/></svg>`);
    const result = await callTool(harness.server, "doc_render_preview", { docId, referencePath: "ref.png", inlineImage: false, ...args });
    return { result, svg: harness.renderedSvgs.at(-1) ?? "" };
  }
  const imageAttrs = (svg: string) => svg.match(/<image[^>]*>/)![0];

  it("places the overlay inside referenceRegion", async () => {
    const { result, svg } = await render({ referenceMode: "overlay", referenceRegion: { x: 20, y: 30, width: 80, height: 60 } });
    expect(result.isError).toBeFalsy();
    for (const attr of ['x="20"', 'y="30"', 'width="80"', 'height="60"', 'preserveAspectRatio="xMidYMid meet"']) expect(imageAttrs(svg)).toContain(attr);
  });

  it("crops in source pixels, fitted so nothing outside the crop shows", async () => {
    const { svg } = await render({ referenceMode: "overlay", referenceRegion: { x: 0, y: 0, width: 100, height: 100 }, referenceCrop: { x: 5, y: 0, width: 20, height: 10 } });
    const crop = svg.match(/<svg[^>]*viewBox="5 0 20 10"[^>]*>/)![0];
    for (const attr of ['x="0"', 'y="25"', 'width="100"', 'height="50"']) expect(crop).toContain(attr);
    expect(imageAttrs(svg)).toContain('width="40"');
    expect(imageAttrs(svg)).toContain('height="20"');
  });

  it("supports referenceCrop side by side", async () => {
    const { svg } = await render({ referenceCrop: { x: 0, y: 0, width: 10, height: 10 } });
    expect(svg).toContain('viewBox="0 0 10 10"');
  });

  it("accepts a referenceRegion at negative user coordinates", async () => {
    const { result, svg } = await render({ referenceMode: "overlay", referenceRegion: { x: -50, y: -20, width: 80, height: 60 } });
    expect(result.isError).toBeFalsy();
    expect(imageAttrs(svg)).toContain('x="-50"');
  });

  it("keeps the full-canvas overlay when no region or crop is given", async () => {
    const { svg } = await render({ referenceMode: "overlay" });
    expect(imageAttrs(svg)).toContain('width="200"');
    expect(svg).not.toMatch(/<svg[^>]*viewBox="0 0 40 20"/);
  });

  it.each([
    [{ referenceCrop: { x: 35, y: 0, width: 10, height: 10 } }],
    [{ referenceCrop: { x: 0, y: 15, width: 10, height: 10 } }],
    [{ referenceMode: "overlay", referenceRegion: { x: 0, y: 0, width: 0, height: 10 } }],
    [{ referenceCrop: { x: 0, y: -2, width: 10, height: 10 } }],
    [{ referenceCrop: { x: 0, y: 0, width: 10 } }],
    [{ referenceCrop: { x: 40, y: 0, width: 10, height: 10 } }],
    [{ referenceRegion: { x: 0, y: 0, width: 10, height: 10 } }],
    [{ referencePath: undefined, referenceCrop: { x: 0, y: 0, width: 10, height: 10 } }],
  ])("rejects %j", async (args) => {
    const { result } = await render(args);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/reference(Region|Crop)/);
  });
});

describe("doc_trace_silhouette", () => {
  async function trace(png: Buffer, args: Record<string, unknown> = {}, svg?: string) {
    const harness = createProHarness();
    writeFileSync(path.join(harness.workspaceRoot, "ref.png"), png);
    const { docId, workingPath } = await newDoc(harness.server, svg);
    const result = await callTool(harness.server, "doc_trace_silhouette", { docId, imagePath: "ref.png", ...args });
    const { readFileSync } = await import("node:fs");
    return { harness, docId, result, read: () => readFileSync(workingPath, "utf8") };
  }

  it("traces the largest alpha contour into a locked guide layer", async () => {
    const { result, read } = await trace(cutout, { targetRegion: { x: 0, y: 0, width: 80, height: 40 }, smooth: false });
    const out = data(result);
    expect(out).toMatchObject({ layerId: "reference-guide", sourceWidth: 40, sourceHeight: 20, mode: "alpha", pointCount: 4, bounds: { x: 20, y: 10, width: 40, height: 20 } });
    const root = parseSvg(read()), layer = findById(root, "reference-guide")!, shape = findById(root, out.pathId)!;
    expect(layer.attrs["sodipodi:insensitive"]).toBe("true");
    expect(layer.attrs.style).toContain("opacity: 0.45");
    expect(shape.parent).toBe(layer);
    expect(shape.attrs.style).toMatch(/fill: none/);
    expect(shape.attrs.style).toMatch(/stroke: #00a8e8/);
    expect(shape.attrs.style).toMatch(/stroke-dasharray/);
    expect(shape.attrs.d).toMatch(/^M.*Z$/);
  });

  it("centres in the canvas with meet scaling and can smooth with cubic curves", async () => {
    const disc = rgbaPng(64, 64, (x, y) => (Math.hypot(x - 31.5, y - 31.5) < 24 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
    const { result, read } = await trace(disc);
    const out = data(result);
    expect(out.bounds.x + out.bounds.width / 2).toBeCloseTo(100, 0);
    expect(out.bounds.width).toBeCloseTo(150, -1);
    expect(findById(parseSvg(read()), out.pathId)!.attrs.d).toContain("C");
  });

  it("falls back to the corner background colour for opaque images", async () => {
    const opaque = rgbaPng(40, 20, (x, y) => (inBox(x, y) ? [10, 10, 10, 255] : [250, 250, 250, 255]));
    const { result } = await trace(opaque, { targetRegion: { x: 0, y: 0, width: 40, height: 20 }, smooth: false });
    expect(data(result)).toMatchObject({ mode: "corner-bg", bounds: { x: 10, y: 5, width: 20, height: 10 } });
  });

  it("keeps diagonally touching pixels in one contour", async () => {
    const diagonal = rgbaPng(6, 6, (x, y) => ((x < 3 && y < 3) || (x >= 3 && y >= 3) ? [0, 0, 0, 255] : [0, 0, 0, 0]));
    const { result } = await trace(diagonal, { targetRegion: { x: 0, y: 0, width: 6, height: 6 }, simplifyTolerance: 0, smooth: false });
    expect(data(result).bounds).toEqual({ x: 0, y: 0, width: 6, height: 6 });
  });

  it("reuses its guide layer but refuses to write into artwork", async () => {
    const { harness, docId, result, read } = await trace(cutout, {}, `${SVG_HEAD}<g id="art"><rect width="5" height="5"/></g></svg>`);
    const first = data(result), second = data(await callTool(harness.server, "doc_trace_silhouette", { docId, imagePath: "ref.png" }));
    expect(second.pathId).not.toBe(first.pathId);
    expect(read().match(/id="reference-guide"/g)).toHaveLength(1);
    const refused = await callTool(harness.server, "doc_trace_silhouette", { docId, imagePath: "ref.png", layerId: "art" });
    expect(refused.isError).toBe(true);
  });

  it("is ignored by the audit and removed from exports and silhouette proofs", async () => {
    const { harness, docId, result, read } = await trace(cutout, { targetRegion: { x: 40, y: 60, width: 80, height: 40 } }, `${SVG_HEAD}<text id="t" x="50" y="82" font-size="20">Label text</text></svg>`);
    data(result);
    expect(auditSvgDocument({ svgXml: read() }).issues.filter((issue) => issue.code === "text_leader_overlap")).toEqual([]);
    for (const [tool, args] of [["doc_export", { outputPath: "exports/a.svg" }], ["doc_render_preview", { proofMode: "silhouette", inlineImage: false }]] as const) {
      data(await callTool(harness.server, tool, { docId, ...args }));
      expect(findById(parseSvg(harness.renderedSvgs.at(-1)!), "reference-guide")).toBeNull();
    }
    expect(findById(parseSvg(read()), "reference-guide")).not.toBeNull();
  });

  it("does not let the guide layer displace plain groups in layers_png", async () => {
    const { harness, docId } = await trace(cutout, {}, `${SVG_HEAD}<g id="art"><rect width="5" height="5"/></g></svg>`);
    const out = data(await callTool(harness.server, "doc_export", { docId, profile: "layers_png", outputDir: "layers" }));
    expect(out.outputs.map((entry: any) => entry.layerId)).toEqual(["art"]);
  });

  it.each([
    [{ imagePath: "../ref.png" }],
    [{ alphaThreshold: 0 }],
    [{ simplifyTolerance: -1 }],
    [{ targetRegion: { x: 0, y: 0, width: 0, height: 5 } }],
  ])("rejects %j", async (args) => {
    expect((await trace(cutout, args)).result.isError).toBe(true);
  });

  it("rejects an image without any foreground", async () => {
    const { result } = await trace(rgbaPng(8, 8, () => [0, 0, 0, 0]));
    expect(textOf(result)).toMatch(/foreground/i);
  });
});
