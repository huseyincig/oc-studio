import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { exportWithInkscape, type InkscapeCommandInvocation } from "../src/inkscape-runner";
import { loadWorkspaceImage } from "../src/image-source";
import { inspectPathData } from "../src/svg-path-analyze";
import { findById, getEffectiveStyle, parseSvg, queryNodes } from "../src/svg-xml";
import { stripSafeDoctype } from "../src/svg-xml-sanitize";
import { buildProof } from "../src/svg-proof";
import { computePathBounds } from "../src/svg-path-bounds";
import { callTool, cleanupTempDirs, createProHarness, data, makeTempDir, MOCK_BINARY, newDoc, pngBuffer, SVG_HEAD, textOf } from "./pro-harness";

afterEach(cleanupTempDirs);

const page = (id: string, x: number) => `<inkscape:page id="${id}" x="${x}" y="0" width="200" height="200"/>`;
const pagedSvg = (...pages: string[]) => `${SVG_HEAD}<sodipodi:namedview id="nv">${pages.join("")}</sodipodi:namedview><rect width="5" height="5"/></svg>`;

describe("export with --export-page (Inkscape 1.4.3)", () => {
  /** Mimics 1.4.3, which drops the dotted segment before the extension when a page is exported. */
  const exportPaged = async (svg: string, spec: { page?: number | "all"; format?: "png" | "pdf" }, outName = "hero.v2.png") => {
    const dir = makeTempDir(), svgPath = path.join(dir, "in.svg"), outPath = path.join(dir, outName);
    writeFileSync(svgPath, svg);
    const calls: InkscapeCommandInvocation[] = [];
    const executor = (invocation: InkscapeCommandInvocation) => {
      calls.push(invocation);
      let output = invocation.args.find((arg) => arg.startsWith("--export-filename="))!.slice("--export-filename=".length);
      if (invocation.args.some((arg) => arg.startsWith("--export-page="))) {
        output = path.join(path.dirname(output), path.basename(output).replace(/\.[^.]*(?=\.[^.]+$)/, ""));
      }
      writeFileSync(output, pngBuffer(2, 2));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const result = await exportWithInkscape(MOCK_BINARY, svgPath, outPath, { ...spec, executor }).catch((error: Error) => error);
    return { result, calls, outPath };
  };

  it("uses a temp name Inkscape cannot rewrite", async () => {
    const { result, calls, outPath } = await exportPaged(pagedSvg(page("p1", 0), page("p2", 220)), { page: 2 });
    expect(result).toMatchObject({ outputPath: outPath });
    const temp = calls[0].args.find((arg) => arg.startsWith("--export-filename="))!.slice("--export-filename=".length);
    expect(path.basename(temp).split(".")).toHaveLength(2);
    expect(calls[0].args).toContain("--export-page=2");
  });
  it("omits the flag for the single implicit page", async () => {
    for (const spec of [{ page: 1 }, { page: "all" as const, format: "pdf" as const }]) {
      const { result, calls } = await exportPaged(`${SVG_HEAD}</svg>`, spec);
      expect(result).not.toBeInstanceOf(Error);
      expect(calls[0].args.some((arg) => arg.startsWith("--export-page"))).toBe(false);
    }
  });
  it("rejects a page beyond the page count before spawning", async () => {
    for (const [svg, requested] of [[`${SVG_HEAD}</svg>`, 2], [pagedSvg(page("p1", 0), page("p2", 220)), 3]] as const) {
      const { result, calls } = await exportPaged(svg, { page: requested });
      expect((result as Error).message).toMatch(/page \d+ does not exist/i);
      expect(calls).toHaveLength(0);
    }
  });
});

describe("doc_path_ops inset/outset without CLI actions", () => {
  const svg = `${SVG_HEAD}<path id="p" d="M 10 10 H 30 V 30 H 10 Z"/><g transform="scale(2)"><path id="s" d="M 10 10 H 30 V 30 H 10 Z"/></g><rect id="r" width="4" height="4"/></svg>`;
  const bounds = (file: string, id: string) => computePathBounds(findById(parseSvg(readFileSync(file, "utf8")), id)!.attrs.d);
  const setup = async () => {
    const harness = createProHarness();
    return { ...harness, ...(await newDoc(harness.server, svg)) };
  };

  it("offsets in root user units with no Inkscape process", async () => {
    const { server, calls, docId, workingPath } = await setup();
    const grown = data(await callTool(server, "doc_path_ops", { docId, op: "outset", targetIds: ["p", "s"] }));
    expect(grown).toMatchObject({ op: "outset", changed: true, geometryChanged: true, distance: 2 });
    expect(grown.snapshotId).toBeTruthy();
    expect(bounds(workingPath, "p")).toEqual({ x: 8, y: 8, width: 24, height: 24 });
    expect(bounds(workingPath, "s")).toEqual({ x: 9, y: 9, width: 22, height: 22 });
    data(await callTool(server, "doc_path_ops", { docId, op: "inset", targetId: "p", distance: 5 }));
    expect(bounds(workingPath, "p")).toEqual({ x: 13, y: 13, width: 14, height: 14 });
    expect(calls).toHaveLength(0);
  });
  it("fails atomically on non-path targets and bad distances", async () => {
    const { server, docId, workingPath } = await setup();
    const before = readFileSync(workingPath, "utf8");
    const rect = await callTool(server, "doc_path_ops", { docId, op: "inset", targetIds: ["p", "r"] });
    expect(rect.isError).toBe(true);
    expect(textOf(rect)).toMatch(/object_to_path/);
    for (const distance of [0, -2, "x"]) expect((await callTool(server, "doc_path_ops", { docId, op: "outset", targetId: "p", distance })).isError).toBe(true);
    expect(readFileSync(workingPath, "utf8")).toBe(before);
  });
});

describe("logo sheet and wireframe budget", () => {
  it("keeps a white-filled, dark-stroked logo legible", () => {
    const sheet = buildProof(parseSvg(`${SVG_HEAD}<g stroke="#111111" stroke-width="6"><circle id="mark" cx="100" cy="100" r="80" fill="#ffffff"/></g></svg>`), "logo_sheet");
    expect(getEffectiveStyle(findById(sheet, "mark")!, "fill")).toBe("#ffffff");
    expect(getEffectiveStyle(findById(sheet, "mark")!, "stroke")).toBe("#000000");
  });
  const huge = `M 0 0 ${Array.from({ length: 4500 }, (_u, i) => `C ${i % 200} 1 ${i % 200} 2 ${i % 200} ${i % 190}`).join(" ")}`;
  it("shares one anchor budget between handles and dots and reports truncation", async () => {
    const report: { truncated?: boolean } = {};
    const proof = buildProof(parseSvg(`${SVG_HEAD}<path id="p" d="${huge}"/></svg>`), "wireframe", report);
    expect(queryNodes(findById(proof, "__oc_proof_overlay")!, "line").length + queryNodes(findById(proof, "__oc_proof_overlay")!, "circle").length).toBeLessThanOrEqual(4000);
    expect(report.truncated).toBe(true);
    const { server } = createProHarness();
    const { docId } = await newDoc(server, `${SVG_HEAD}<path id="p" d="${huge}"/></svg>`);
    expect(data(await callTool(server, "doc_render_preview", { docId, proofMode: "wireframe", inlineImage: false }))).toMatchObject({ overlayTruncated: true });
  });
});

describe("path inspection output caps", () => {
  it("caps returned nodes and commands while keeping full counts", () => {
    const report = inspectPathData(`M 0 0 ${"l 1 1 ".repeat(9000)}M 0 5 l 5 0`);
    expect(report).toMatchObject({ nodeCount: 9003, commandCount: 9003, subpathCount: 2, truncated: true });
    expect(report.subpaths.reduce((sum, s) => sum + s.nodes.length, 0)).toBe(2000);
    expect(report.subpaths[0].nodeCount).toBe(9001);
    expect(report.commands).toHaveLength(2000);
    expect(report.selfIntersections.truncated).toBe(true);
    expect(inspectPathData("M 0 0 L 1 1").truncated).toBe(false);
  });
  it("caps returned subpaths", () => {
    const report = inspectPathData("M 0 0 l 1 1 ".repeat(900));
    expect(report).toMatchObject({ subpathCount: 900, truncated: true });
    expect(report.subpaths).toHaveLength(500);
  });
});

describe("input hardening", () => {
  const jpeg = (w: number, h: number) => { const b = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 0x11, 8, 0, 0, 0, 0, 3, 1, 0x22, 0, 0xff, 0xd9]); b.writeUInt16BE(h, 7); b.writeUInt16BE(w, 9); return b; };
  const webp = (w: number, h: number) => { const b = Buffer.alloc(30); b.write("RIFF", 0); b.write("WEBPVP8X", 8); b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); return b; };
  const png = (w: number, h: number) => { const b = pngBuffer(1, 1); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };

  it.each([["png", png], ["jpg", jpeg], ["webp", webp]] as const)("rejects oversized %s headers", (ext, make) => {
    const dir = makeTempDir(), load = (w: number, h: number) => { writeFileSync(path.join(dir, `a.${ext}`), make(w, h)); return loadWorkspaceImage(dir, `a.${ext}`); };
    expect(load(16384, 3000)).toMatchObject({ width: 16384, height: 3000 });
    expect(() => load(16385, 1)).toThrow(/dimensions/i);
    expect(() => load(1, 16385)).toThrow(/dimensions/i);
    expect(() => load(9000, 8000)).toThrow(/dimensions/i);
  });
  it("accepts at most one DOCTYPE", () => {
    expect(stripSafeDoctype("<!DOCTYPE svg><svg/>")).toBe("<svg/>");
    expect(() => stripSafeDoctype("<!DOCTYPE svg><!DOCTYPE svg><svg/>")).toThrow(/DOCTYPE and ENTITY/);
    expect(() => stripSafeDoctype("<!DOC<!DOCTYPE svg>TYPE svg><svg/>")).toThrow(/DOCTYPE and ENTITY/);
  });
});
