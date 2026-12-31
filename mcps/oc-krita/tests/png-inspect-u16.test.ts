/** 16-bit PNGs, as exported by Krita U16 documents, through the inspector and doc_render_export. */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createOcKritaServer, PNG_SIGNATURE, type KritaBridgeStatus, type OcKritaBridgeClient } from "../src/index";
import { inspectPngBuffer } from "../src/png-inspect";

const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, "ascii"); data.copy(out, 8);
  return out;
}
function paeth(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - upLeft);
  return a <= b && a <= c ? left : b <= c ? up : upLeft;
}
/** Real 16-bit big-endian PNG; `filters[y % n]` picks the scanline filter. */
function png16(colorType: 0 | 2 | 4 | 6, width: number, pixels: number[][], filters = [0]): Buffer {
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType], bpp = channels * 2, height = pixels.length / width;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 16; ihdr[9] = colorType;
  const rows: number[] = [];
  let previous = Buffer.alloc(width * bpp);
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(width * bpp), filter = filters[y % filters.length];
    pixels.slice(y * width, (y + 1) * width).forEach((pixel, x) => pixel.forEach((value, c) => row.writeUInt16BE(value, x * bpp + c * 2)));
    rows.push(filter);
    row.forEach((value, i) => {
      const left = i >= bpp ? row[i - bpp] : 0, up = previous[i], upLeft = i >= bpp ? previous[i - bpp] : 0;
      rows.push((value - [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter]) & 0xff);
    });
    previous = row;
  }
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0))]);
}
const MAX = 65535;

describe("16-bit PNG inspection", () => {
  it("reports RGBA ratios on the 8-bit scale through all five scanline filters", () => {
    const white = [MAX, MAX, MAX, MAX], black = [0, 0, 0, MAX], clear = [1234, 5678, 9012, 0];
    // 4112 is alpha 16 on the 8-bit scale (still invisible); 4369 is 17.
    const pixels = [white, black, clear, [MAX, MAX, MAX, 4112], white, black, clear, [0, 0, 0, 4369], [62194, 62194, 62194, MAX], [62193, 62193, 62193, MAX]];
    const result = inspectPngBuffer(png16(6, 2, pixels, [0, 1, 2, 3, 4]));
    expect(result).toMatchObject({ width: 2, height: 5, bitDepth: 16, colorType: 6, hasAlpha: true, allBlank: false });
    expect(result.transparentRatio).toBeCloseTo(3 / 10);
    expect(result.nearWhiteRatio).toBeCloseTo(3 / 7);
    expect(result.clippedHighlightsRatio).toBeCloseTo(2 / 7);
    expect(result.clippedShadowsRatio).toBeCloseTo(3 / 7);
    expect(result.meanLuma).toBeCloseTo((255 * 2 + (62194 + 62193) / 257) / 7);
  });

  it.each([
    [0, [[0], [MAX]], false],
    [2, [[0, 0, 0], [MAX, MAX, MAX]], false],
    [4, [[0, MAX], [MAX, MAX]], true],
  ] as const)("decodes colour type %i", (colorType, pixels, hasAlpha) => {
    const result = inspectPngBuffer(png16(colorType, 2, pixels.map((pixel) => [...pixel])));
    expect(result).toMatchObject({ bitDepth: 16, colorType, hasAlpha, allBlank: false, nearWhiteRatio: 0.5, clippedShadowsRatio: 0.5, meanLuma: expect.closeTo(127.5) });
  });

  it("uses both sample bytes and the same blank tolerance as 8-bit", () => {
    expect(inspectPngBuffer(png16(0, 2, [[0], [514]])).allBlank).toBe(true);
    expect(inspectPngBuffer(png16(0, 2, [[0], [515]])).allBlank).toBe(false);
    expect(inspectPngBuffer(png16(0, 1, [[0x01ff]])).meanLuma).toBeCloseTo(0x01ff / 257);
    expect(inspectPngBuffer(png16(6, 1, [[MAX, MAX, MAX, 0]])).allBlank).toBe(true);
  });

  it("lets doc_render_export verify a live U16 preview and export", async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-u16-")));
    tempDirs.push(root);
    const status = { installed: true, enabledInKritaRc: true, running: true } as KritaBridgeStatus;
    const bridgeClient: OcKritaBridgeClient = {
      status: async () => status, install: async () => status, uninstall: async () => status,
      call: async (_op, args) => { writeFileSync(args.outputPath as string, png16(6, 2, [[MAX, 0, 0, MAX], [0, 0, 0, 0]])); return { ok: true, data: {} }; },
    };
    const { server, runtime } = createOcKritaServer({ workspaceRoot: root, bridgeClient });
    const session = runtime.store.createSession({ title: "u16", initialBuffer: Buffer.from("KRA") });
    for (const args of [{ mode: "preview" }, { mode: "export", outputPath: "out.png" }]) {
      const response: any = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "doc_render_export", arguments: { docId: session.id, inlineImage: false, ...args } } });
      expect(response.result.isError, response.result.content[0].text).toBeUndefined();
      // Only previews return the metrics; exports report that inspection passed.
      expect(response.result.content[0].text).toContain(args.mode === "preview" ? '"bitDepth": 16' : '"verified": true');
    }
  });
});
