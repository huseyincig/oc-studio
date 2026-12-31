import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { PNG_SIGNATURE, ensurePngSrgbChunk } from "../src/png-inspect";
import { tracePathSubpaths } from "../src/svg-path-bounds";
import { embedPngSrgbChunk } from "../src/tools-export";
import { auditSvgDocument } from "../src/svg-audit";
import { applyEditBatch } from "../src/svg-edit";
import { findById, parseSvg } from "../src/svg-xml";
import type { EditOp } from "../src/types";
import { callTool, cleanupTempDirs, createProHarness, data, newDoc, pngBuffer, textOf, SVG_HEAD } from "./pro-harness";

afterEach(cleanupTempDirs);

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
function pngWith(prefixChunks: Buffer[]): Buffer {
  const width = 4, height = 4, stride = width * 3 + 1, raw = Buffer.alloc(height * stride, 90);
  for (let y = 0; y < height; y += 1) raw[y * stride] = 0;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from(PNG_SIGNATURE), chunk("IHDR", ihdr), ...prefixChunks, chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
interface ParsedChunk { type: string; length: number; data: Buffer; crc: number }
function parsePng(buffer: Buffer): ParsedChunk[] {
  expect(buffer.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE))).toBe(true);
  const chunks: ParsedChunk[] = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length), crc = buffer.readUInt32BE(offset + 8 + length);
    chunks.push({ type, length, data: Buffer.from(data), crc });
    offset += 12 + length;
    if (type === "IEND") break;
  }
  return chunks;
}
function idatBytes(buffer: Buffer): Buffer {
  return Buffer.concat(parsePng(buffer).filter((entry) => entry.type === "IDAT").map((entry) => entry.data));
}

describe("PNG sRGB chunk embedding", () => {
  it("inserts a valid sRGB chunk after IHDR without altering IDAT bytes", () => {
    const input = pngBuffer(4, 4), output = ensurePngSrgbChunk(input), parsed = parsePng(output);
    expect(parsed.map((entry) => entry.type)).toEqual(["IHDR", "sRGB", "IDAT", "IEND"]);
    expect(output.length).toBe(input.length + 13);
    const srgb = parsed[1];
    expect(srgb.length).toBe(1);
    expect(srgb.data).toEqual(Buffer.from([0]));
    expect(srgb.crc).toBe(crc32(Buffer.concat([Buffer.from("sRGB", "ascii"), srgb.data])));
    expect(idatBytes(output).equals(idatBytes(input))).toBe(true);
  });

  it("leaves PNGs that already carry sRGB or iCCP untouched", () => {
    const tagged = pngWith([chunk("sRGB", Buffer.from([0]))]);
    const srgbOut = ensurePngSrgbChunk(tagged);
    expect(srgbOut.equals(tagged)).toBe(true);
    expect(parsePng(srgbOut).filter((entry) => entry.type === "sRGB")).toHaveLength(1);

    const icc = pngWith([chunk("iCCP", Buffer.from("ICC\0\x00\x01\x02", "latin1"))]);
    const iccOut = ensurePngSrgbChunk(icc);
    expect(iccOut.equals(icc)).toBe(true);
    expect(parsePng(iccOut).map((entry) => entry.type)).toEqual(["IHDR", "iCCP", "IDAT", "IEND"]);
  });

  it("returns truncated buffers unchanged (missing IDAT and/or IEND)", () => {
    const full = pngBuffer(4, 4);
    const afterIhdr = full.subarray(0, 33); // signature + IHDR chunk only
    expect(ensurePngSrgbChunk(Buffer.from(afterIhdr)).equals(afterIhdr)).toBe(true);
    const noIend = full.subarray(0, full.length - 12); // drop the 12-byte IEND chunk
    expect(ensurePngSrgbChunk(Buffer.from(noIend)).equals(noIend)).toBe(true);
    const ihdrPlusIend = Buffer.concat([full.subarray(0, 33), full.subarray(full.length - 12)]);
    expect(ensurePngSrgbChunk(ihdrPlusIend).equals(ihdrPlusIend)).toBe(true);
  });

  it("embeds sRGB in doc_export PNG deliverables", async () => {
    const { server } = createProHarness();
    const { docId } = await newDoc(server);
    const result = data(await callTool(server, "doc_export", { docId, format: "png", outputPath: "exports/final.png" }));
    const bytes = readFileSync(result.outputPath as string);
    expect(parsePng(bytes).map((entry) => entry.type)).toContain("sRGB");
  });

  it("preserves plain permission bits and strips setuid bits when embedding sRGB", () => {
    const harness = createProHarness();
    mkdirSync(path.join(harness.workspaceRoot, "exports"), { recursive: true });
    const target = path.join(harness.workspaceRoot, "exports/final.png");
    writeFileSync(target, pngBuffer(2, 2));
    chmodSync(target, 0o4640);
    embedPngSrgbChunk(target);
    const mode = statSync(target).mode;
    expect(mode & 0o777).toBe(0o640);
    expect(mode & 0o7000).toBe(0);
    expect(parsePng(readFileSync(target)).map((entry) => entry.type)).toContain("sRGB");
  });
});

describe("callout and dimension label geometry ids", () => {
  const base = `${SVG_HEAD}<defs/><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="a" x="0" y="0" width="20" height="20"/></g></svg>`;
  const run = (ops: unknown[], svg = base) => parseSvg(applyEditBatch(svg, ops as EditOp[]).svg);

  it("assigns deterministic ${id}-label ids to dimension and callout text", () => {
    const root = run([
      { op: "create_dimension", id: "dim", from: { x: 10, y: 100 }, to: { x: 40, y: 140 }, offset: 20 },
      { op: "create_callout", id: "note", anchor: { x: 100, y: 100 }, label: { x: 40, y: 40 }, text: "Valve" },
    ]);
    const dimensionLabel = findById(root, "dim-label");
    expect(dimensionLabel?.name).toBe("text");
    expect(dimensionLabel?.children[0].text).toBe("50");
    const calloutLabel = findById(root, "note-label");
    expect(calloutLabel?.name).toBe("text");
    expect(calloutLabel?.children[0].text).toBe("Valve");
  });

  it("uniqueness-checks label ids against pre-existing ${id}-label elements", () => {
    const seeded = `${SVG_HEAD}<defs/><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="a" x="0" y="0" width="20" height="20"/><rect id="dim-label" x="0" y="0" width="5" height="5"/><rect id="note-label" x="0" y="0" width="5" height="5"/></g></svg>`;
    const ops: EditOp[] = [
      { op: "create_dimension", id: "dim", from: { x: 10, y: 100 }, to: { x: 40, y: 140 }, offset: 20 },
      { op: "create_callout", id: "note", anchor: { x: 100, y: 100 }, label: { x: 40, y: 40 }, text: "Valve" },
    ];
    const svg = applyEditBatch(seeded, ops).svg, root = parseSvg(svg);
    expect(findById(root, "dim-label-1")?.name).toBe("text");
    expect(findById(root, "dim-label-1")?.children[0].text).toBe("50");
    expect(findById(root, "note-label-1")?.name).toBe("text");
    expect(findById(root, "note-label-1")?.children[0].text).toBe("Valve");
    expect(auditSvgDocument({ svgXml: svg }).issues.filter((issue) => issue.code === "duplicate_id")).toEqual([]);
  });

  it("does not flag a slanted dimension label against its own dimension line", () => {
    const svg = applyEditBatch(base, [{ op: "create_dimension", id: "dim", from: { x: 10, y: 100 }, to: { x: 40, y: 140 }, offset: 20 }] as EditOp[]).svg;
    const issues = auditSvgDocument({ svgXml: svg }).issues.filter((issue) => issue.code === "text_leader_overlap");
    expect(issues).toEqual([]);
  });
});

describe("tracePathSubpaths closed subpaths", () => {
  it("already includes the closing segment point for closed subpaths", () => {
    const [closed] = tracePathSubpaths("M0 0 H10 V10 Z");
    expect(closed.closed).toBe(true);
    expect(closed.points[0]).toEqual({ x: 0, y: 0 });
    expect(closed.points[closed.points.length - 1]).toEqual(closed.points[0]);
    const [open] = tracePathSubpaths("M0 0 H10 V10");
    expect(open.closed).toBe(false);
    expect(open.points[open.points.length - 1]).toEqual({ x: 10, y: 10 });
  });
});

describe("text vs leader collision audit", () => {
  const text = `<text id="t1" x="50" y="60" font-size="20" fill="#000000">Label</text>`;
  const audit = (body: string) => auditSvgDocument({
    svgXml: `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">${body}</svg>`,
  });
  const leaderIssues = (body: string) => audit(body).issues.filter((issue) => issue.code === "text_leader_overlap");

  it.each([
    ["line", `<line id="leader-line" x1="10" y1="54" x2="180" y2="54" stroke="#000000" stroke-width="1"/>`, "leader-line"],
    ["polyline", `<polyline id="leader-poly" points="10,54 180,54" fill="none" stroke="#000000" stroke-width="1"/>`, "leader-poly"],
    ["stroked open path", `<path id="leader-path" d="M10 54 H180" fill="none" stroke="#000000" stroke-width="1"/>`, "leader-path"],
  ])("flags a %s crossing the text box, naming both ids", (_kind, shape, shapeId) => {
    const issues = leaderIssues(`${shape}${text}`);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("warning");
    expect(issues[0].elementId).toBe("t1");
    expect(issues[0].details?.pair).toEqual(["t1", shapeId]);
    expect(issues[0].message).toContain("t1");
    expect(issues[0].message).toContain(shapeId);
  });

  it("does not flag a filled card rect behind the text", () => {
    const issues = leaderIssues(`<rect id="card" x="30" y="30" width="150" height="60" fill="#ffffff" stroke="#000000"/>${text}`);
    expect(issues).toEqual([]);
  });

  it("does not flag a leader that misses the text box", () => {
    const issues = leaderIssues(`<line id="leader-miss" x1="10" y1="20" x2="180" y2="20" stroke="#000000" stroke-width="1"/>${text}`);
    expect(issues).toEqual([]);
  });

  it("ignores a large filled closed path card whose area dwarfs the text box", () => {
    const issues = leaderIssues(`<path id="big-card" d="M10 54 H190 V180 H10 Z" fill="#ffffff" stroke="#000000"/>${text}`);
    expect(issues).toEqual([]);
  });

  it.each([
    ["unstroked line", `<line id="skip-1" x1="10" y1="54" x2="180" y2="54" fill="none" stroke="none" stroke-width="1"/>`],
    ["zero-width stroke", `<line id="skip-2" x1="10" y1="54" x2="180" y2="54" stroke="#000000" stroke-width="0"/>`],
    ["fully transparent line (opacity)", `<line id="skip-3" x1="10" y1="54" x2="180" y2="54" stroke="#000000" stroke-width="1" opacity="0"/>`],
    ["fully transparent stroke (stroke-opacity)", `<line id="skip-4" x1="10" y1="54" x2="180" y2="54" stroke="#000000" stroke-width="1" stroke-opacity="0"/>`],
    ["unstroked open path", `<path id="skip-5" d="M10 54 H180" fill="none" stroke="none" stroke-width="1"/>`],
    ["fully transparent polyline", `<polyline id="skip-6" points="10,54 180,54" fill="none" stroke="#000000" stroke-width="1" opacity="0"/>`],
  ])("does not flag a %s crossing the text box", (_kind, shape) => {
    expect(leaderIssues(`${shape}${text}`)).toEqual([]);
  });

  it("does not flag a leader on the background layer", () => {
    const issues = leaderIssues(
      `<g id="layer-01-background" inkscape:groupmode="layer" inkscape:label="01-background"><line id="bg-line" x1="10" y1="54" x2="180" y2="54" stroke="#000000" stroke-width="1"/></g>${text}`,
    );
    expect(issues).toEqual([]);
  });

  it("flags a stroke crossing rotated text when tested in text-local coordinates", () => {
    const rotated = `<text id="rt" x="100" y="100" font-size="20" fill="#000000" transform="rotate(45 100 100)">Label</text>`;
    const cross = `<line id="cross" x1="85" y1="115" x2="115" y2="85" stroke="#000000" stroke-width="1"/>`;
    const issues = leaderIssues(`${cross}${rotated}`);
    expect(issues).toHaveLength(1);
    expect(issues[0].elementId).toBe("rt");
    expect(issues[0].details?.pair).toEqual(["rt", "cross"]);
  });
});

describe("doc_render_preview objectId overlay guard", () => {
  it("fails fast instead of silently dropping overlay reference or root grid/safeZone overlays", async () => {
    const harness = createProHarness();
    writeFileSync(path.join(harness.workspaceRoot, "ref.png"), pngBuffer(4, 4));
    const { docId } = await newDoc(harness.server, `${SVG_HEAD}<rect id="hero" x="10" y="10" width="40" height="40" fill="#ff0000"/></svg>`);
    const callsBefore = harness.calls.length;

    const overlay = await callTool(harness.server, "doc_render_preview", {
      docId, objectId: "hero", referencePath: "ref.png", referenceMode: "overlay", inlineImage: false,
    });
    expect(overlay.isError).toBe(true);
    expect(textOf(overlay)).toMatch(/export-id-only/);
    expect(textOf(overlay)).toMatch(/objectId/);
    expect(textOf(overlay)).toMatch(/region/);

    for (const args of [{ grid: true }, { safeZone: true }]) {
      const result = await callTool(harness.server, "doc_render_preview", { docId, objectId: "hero", inlineImage: false, ...args });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/export-id-only/);
    }

    const wireframe = await callTool(harness.server, "doc_render_preview", { docId, objectId: "hero", proofMode: "wireframe", inlineImage: false });
    expect(wireframe.isError).toBe(true);
    expect(textOf(wireframe)).toMatch(/wireframe/);
    expect(textOf(wireframe)).toMatch(/export-id-only/);
    expect(harness.calls.length).toBe(callsBefore);
  });
});
