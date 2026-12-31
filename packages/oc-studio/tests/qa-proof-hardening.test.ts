import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { decodePng } from "../src/qa/proof-png.js";
import { printFindings } from "../src/qa/qa-still.js";
import { resize } from "../src/qa/proof-raster.js";
import { registerQaProofTool } from "../src/qa/proof-tool.js";
import type { QaRunnerDeps } from "../src/qa/qa-runner.js";

let root: string;
let outside: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "proof-hard-"));
  outside = mkdtempSync(join(tmpdir(), "proof-hard-out-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
  return out;
}
/** Solid 8-bit RGBA. */
function png(width: number, height: number, rgba = [255, 0, 0, 255], extra: Buffer[] = []): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.alloc(width * 4 + 1);
  for (let x = 0; x < width; x += 1) row.set(rgba, 1 + x * 4);
  const rows = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y += 1) row.copy(rows, y * row.length);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), ...extra,
    chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0)),
  ]);
}
function put(path: string, content: Buffer | string): string {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), content);
  return path;
}

async function run(input: Record<string, unknown>, runner?: Partial<QaRunnerDeps>): Promise<any> {
  const tools: any[] = [];
  registerQaProofTool({ add: (entry: unknown) => tools.push(entry) }, {
    workspaceDir: root, ctx: {}, config: createDefaultConfig(), ...(runner ? { runner } : {}),
  });
  return (await tools[0].execute({ deliverable: "post", ...input })).output;
}
const audit = (svg: string): Promise<any> => run({ mode: "svg_audit", files: [put("a.svg", svg)] });
const data = (width: number, height: number): string => `data:image/png;base64,${png(width, height).toString("base64")}`;

describe("svg lengths", () => {
  it.each([
    ['width="50%" height="50%"', 60],
    ['width="25.4mm" height="25.4mm"', 300],
    ['width="1in" height="2.54cm"', 300],
    ['width="72pt" height="6pc"', 300],
    ['width="50%"', 60],
    ['height="1in"', 300],
  ])("resolves %s for effectivePpi", async (size, ppi) => {
    const output = await audit(
      `<svg width="10in" height="10in" viewBox="0 0 960 960"><image ${size} href="${data(300, 300)}"/></svg>`);
    expect(output.metrics.images.items[0].effectivePpi).toBe(ppi);
    expect(output.metrics.boundsOverflow).toEqual([]);
  });

  it("measures shape bounds in percentages and units", async () => {
    const output = await audit(
      '<svg viewBox="0 0 100 100"><rect x="60%" width="50%" height="10"/><rect width="2in" height="10"/></svg>');
    expect(output.metrics.boundsOverflow).toEqual([
      expect.objectContaining({ right: 10 }), expect.objectContaining({ right: 92 }),
    ]);
  });

  it("omits effectivePpi for a length it cannot resolve", async () => {
    const output = await audit(`<svg viewBox="0 0 100 100"><image width="3em" height="3em" href="${data(30, 30)}"/></svg>`);
    expect(output.metrics.images.items[0]).not.toHaveProperty("effectivePpi");
    expect(output.notes.join(" ")).toMatch(/could not be resolved/);
  });
});

describe("svg structure", () => {
  it.each(["defs", "pattern", "symbol", "mask"])("inventories an image inside <%s>", async (holder) => {
    const output = await audit(
      `<svg viewBox="0 0 10 10"><${holder}><image width="900" height="900" href="${data(3, 3)}"/></${holder}></svg>`);
    expect(output.metrics.images).toMatchObject({ count: 1, embeddedCount: 1, items: [{ indirect: true, pixelWidth: 3 }] });
    expect(output.metrics.images.items[0]).not.toHaveProperty("effectivePpi");
    expect(output.metrics.boundsOverflow).toEqual([]);
    expect(output.notes.join(" ")).toMatch(/indirect/);
  });

  it("decodes entities and character references", async () => {
    put("art/a&b.png", png(2, 2));
    const output = await audit(
      '<svg viewBox="0 0 10 10"><text style="font-family: &quot;Fraunces&quot;, serif">a</text>' +
      '<text font-family="Inter&#10;&amp;&#x20;Co">b</text><style>.a{font-family:&apos;Lora&apos;}</style>' +
      '<image width="2" height="2" href="art/a&amp;b.png"/></svg>');
    expect(output.metrics.fontFamilies).toEqual(expect.arrayContaining(["Fraunces", "serif", "Inter\n& Co", "Lora"]));
    expect(output.metrics.images.items[0]).toMatchObject({ source: "linked", pixelWidth: 2 });
  });

  it("decodes each reference once and leaves CDATA as written", async () => {
    const output = await audit(
      '<svg><text font-family="&amp;quot;">a</text><style><![CDATA[.a{font-family:"A&amp;B"}]]></style></svg>');
    expect(output.metrics.fontFamilies).toEqual(expect.arrayContaining(["&quot;", "A&amp;B"]));
  });

  it("notes display:none subtrees and nested viewports without measuring them", async () => {
    const output = await audit(
      '<svg viewBox="0 0 10 10"><g display="none"><rect width="99" height="9"/></g>' +
      '<g style="display: none"><rect width="99" height="9"/></g>' +
      `<svg x="0" viewBox="0 0 999 999"><rect width="999" height="9"/><image width="9" height="9" href="${data(3, 3)}"/></svg></svg>`);
    expect(output.metrics.boundsOverflow).toEqual([]);
    expect(output.metrics.images.items[0]).not.toHaveProperty("effectivePpi");
    expect(output.notes.join(" ")).toMatch(/display:none/);
    expect(output.notes.join(" ")).toMatch(/nested <svg>/);
  });

  it("follows deep transforms in one pass and refuses deeper nesting", async () => {
    const deep = (levels: number): string =>
      `<svg viewBox="0 0 10 10">${'<g transform="translate(1,0)">'.repeat(levels)}<rect width="1" height="1"/>${"</g>".repeat(levels)}</svg>`;
    expect((await audit(deep(250))).metrics.boundsOverflow[0]).toMatchObject({ right: 241 });
    await expect(audit(deep(300))).rejects.toThrow(/nest/);
  });

  it("caps elements, file size and transform length", async () => {
    await expect(audit(`<svg>${"<g/>".repeat(100_001)}</svg>`)).rejects.toThrow(/elements/);
    const long = await audit(`<svg viewBox="0 0 10 10"><rect width="1" height="1" transform="${"translate(99) ".repeat(1000)}"/></svg>`);
    expect(long.metrics.boundsOverflow).toEqual([]);
    expect(long.notes.join(" ")).toMatch(/transform/);
    const big = put("big.svg", "<svg/>");
    truncateSync(join(root, big), 33 * 1024 * 1024);
    await expect(run({ mode: "svg_audit", files: [big] })).rejects.toThrow(/32 MB/);
  }, 30_000);

  it("reads the path that passed containment, once per file", async () => {
    put("art/logo.png", png(4, 4));
    const output = await audit(
      `<svg viewBox="0 0 10 10">${'<image width="4" height="4" href="art\\logo.png"/>'.repeat(3)}</svg>`);
    expect(output.metrics.images.items).toHaveLength(3);
    for (const item of output.metrics.images.items) expect(item).toMatchObject({ source: "linked", pixelWidth: 4 });
  });

  it("caps the number of distinct linked files", async () => {
    const links = Array.from({ length: 70 }, (_, index) => {
      put(`art/${index}.png`, png(1, 1));
      return `<image width="1" height="1" href="art/${index}.png"/>`;
    }).join("");
    const output = await audit(`<svg viewBox="0 0 10 10">${links}</svg>`);
    expect(output.notes.join(" ")).toMatch(/linked file limit/i);
  });
});

describe("raster limits", () => {
  it("refuses sides above 16384 px", async () => {
    expect(decodePng(png(16385, 1))).toBeUndefined();
    expect(decodePng(png(1, 16385))).toBeUndefined();
    expect(decodePng(png(16384, 1))).toBeDefined();
    const exec = async () => ({
      ok: true, code: 0, stderr: "", truncated: false, timedOut: false, aborted: false, missingBinary: false,
      stdout: JSON.stringify({ streams: [{ codec_type: "video", width: 20000, height: 1 }], format: {} }),
    });
    await expect(run({ mode: "value_proof", files: [put("a.jpg", "x")] }, { exec, find: async () => "/bin/tool" }))
      .rejects.toThrow(/16384/);
  });

  it("refuses extreme-aspect resize work", async () => {
    const flat = { width: 1, height: 9000, data: Buffer.alloc(36000) };
    expect(() => resize(flat, 9000, 1)).toThrow(/resample/);
    const reference = put("tall.png", png(1, 9000));
    const candidatePath = put("wide.png", png(9000, 1));
    // Letterboxing never builds the stretched frame, so the sheet itself stays cheap.
    const output = await run({ mode: "compare_sheet", referencePath: reference, candidatePath });
    expect(output.metrics).toMatchObject({ letterboxed: true });
  });
});

describe("sheets and measurements", () => {
  it("reports alpha differences and notes compositing and letterboxing", async () => {
    const referencePath = put("ref.png", png(40, 40, [255, 255, 255, 255]));
    const candidatePath = put("cand.png", png(40, 20, [255, 255, 255, 0]));
    const output = await run({ mode: "compare_sheet", referencePath, candidatePath });
    // Padding is not measured, so the transparent candidate differs everywhere it lies.
    expect(output.metrics).toMatchObject({ meanAbsoluteDifference: 0, meanAlphaDifference: 1, resized: true });
    expect(output.notes.join(" ")).toMatch(/white/);
    expect(output.notes.join(" ")).toMatch(/letterboxed/);
  });

  it("swaps A4 bleed axes on a landscape canvas and reports the aspect", async () => {
    const zones = async (width: number, height: number): Promise<any> =>
      run({ mode: "safe_zone_overlay", files: [put(`${width}x${height}.png`, png(width, height))], preset: "print_a4_bleed" });
    const landscape = await zones(303, 216);
    expect(landscape.metrics.aspectMatches).toBe(true);
    expect(landscape.metrics.zones[0].insetsPx).toEqual({ top: 3, right: 3, bottom: 3, left: 3 });
    const square = await zones(200, 200);
    expect(square.metrics.aspectMatches).toBe(false);
    expect(square.notes.join(" ")).toMatch(/aspect/);
  });

  it("bounds contrast regions before measuring", async () => {
    const files = [put("a.png", png(8, 8))];
    const region = (size: number) => ({ x: 0, y: 0, width: size, height: size });
    await expect(run({ mode: "region_contrast", files, regions: [region(2001)] })).rejects.toThrow(/4 MP/);
    await expect(run({ mode: "region_contrast", files, regions: Array(5).fill(region(2000)) })).rejects.toThrow(/16 MP/);
  });
});

describe("print metadata limits", () => {
  const stream = (payload: Buffer, tokens = 1): Buffer => Buffer.concat([
    Buffer.from(`${"/ObjStm ".repeat(tokens)}\nstream\n`, "latin1"), payload, Buffer.from("\nendstream\n", "latin1"),
  ]);
  const page = stream(deflateSync(Buffer.from("<< /Type /Page >>")));
  const meta = async (...parts: Buffer[]): Promise<any> => {
    const file = put("a.pdf", Buffer.concat([Buffer.from("%PDF-1.7\n"), ...parts]));
    return (await run({ mode: "print_meta", files: [file] })).metrics;
  };
  const oversized = deflateSync(Buffer.alloc(9 * 1024 * 1024));

  it("inflates a stream once however often its token repeats", async () => {
    expect((await meta(stream(oversized, 3000), page)).pageCount).toBe(1);
  }, 5000);

  it("charges failed oversized streams against the budget", async () => {
    const failures = Array.from({ length: 8 }, () => stream(oversized));
    expect((await meta(...failures, page)).pageCount).toBe(0);
  });

  it("stops after 256 streams", async () => {
    const empty = stream(deflateSync(Buffer.from("x")));
    expect((await meta(...Array<Buffer>(256).fill(empty), page)).pageCount).toBe(0);
    expect((await meta(...Array<Buffer>(255).fill(empty), page)).pageCount).toBe(1);
  });

  it("reads only the first iCCP chunk", async () => {
    const profile = (name: string) =>
      chunk("iCCP", Buffer.concat([Buffer.from(`${name}\0\0`, "latin1"), deflateSync(Buffer.alloc(132))]));
    const file = put("a.png", png(2, 2, [0, 0, 0, 255], [profile("First"), profile("Second")]));
    expect((await run({ mode: "print_meta", files: [file] })).metrics.colorProfile).toBe("First");
  });

  /** Minimal ICC profile whose `desc` tag reads `description` (v2 text form). */
  const describedIcc = (description: string): Buffer => {
    const text = Buffer.from(description, "latin1");
    const tag = Buffer.alloc(12 + text.length + 1);
    tag.write("desc", 0, "latin1");
    tag.writeUInt32BE(text.length + 1, 8);
    text.copy(tag, 12);
    const profile = Buffer.alloc(144 + tag.length);
    profile.writeUInt32BE(1, 128);
    profile.write("desc", 132, "latin1");
    profile.writeUInt32BE(144, 136);
    profile.writeUInt32BE(tag.length, 140);
    tag.copy(profile, 144);
    return profile;
  };

  it("gives the sRGB chunk precedence over iCCP but keeps the ICC description", async () => {
    const srgbChunk = chunk("sRGB", Buffer.from([0]));
    const iccpChunk = chunk("iCCP", Buffer.concat([
      Buffer.from("Display P3\0\0", "latin1"), deflateSync(describedIcc("Display P3 profile")),
    ]));
    for (const extra of [[srgbChunk, iccpChunk], [iccpChunk, srgbChunk]]) {
      const file = put("a.png", png(2, 2, [0, 0, 0, 255], extra));
      const metrics = (await run({ mode: "print_meta", files: [file] })).metrics;
      expect(metrics.colorProfile).toBe("sRGB");
      expect(metrics.profileDescription).toBe("Display P3 profile");
      expect(metrics.iccProfile).toBe(true);
    }
  });

  it("rejects linear-gamma sRGB variants and a foreign iCCP description under an sRGB chunk", () => {
    const undescribed = (name: string) =>
      chunk("iCCP", Buffer.concat([Buffer.from(`${name}\0\0`, "latin1"), deflateSync(Buffer.alloc(132))]));
    for (const name of ["sRGB-elle-V2-g10.icc", "Linear sRGB"]) {
      const file = put("a.png", png(2, 2, [0, 0, 0, 255], [undescribed(name)]));
      const { findings } = printFindings(file, join(root, file), { colorProfile: "sRGB" });
      expect(findings.map((finding) => finding.code)).toEqual(["color-profile"]);
    }
    const srgbChunk = chunk("sRGB", Buffer.from([0]));
    const iccpChunk = chunk("iCCP", Buffer.concat([
      Buffer.from("Display P3\0\0", "latin1"), deflateSync(describedIcc("Display P3 profile")),
    ]));
    for (const extra of [[srgbChunk, iccpChunk], [iccpChunk, srgbChunk]]) {
      const file = put("a.png", png(2, 2, [0, 0, 0, 255], extra));
      expect(printFindings(file, join(root, file), { colorProfile: "sRGB" }).findings).toEqual([]);
      const { findings } = printFindings(file, join(root, file), { colorProfile: "Display P3" });
      expect(findings.map((finding) => finding.code)).toEqual(["color-profile"]);
    }
  });
});

describe("decoder paths and output folder", () => {
  const ok = { ok: true, code: 0, stderr: "", truncated: false, timedOut: false, aborted: false, missingBinary: false };
  const probe = JSON.stringify({ streams: [{ codec_type: "video", width: 2, height: 2 }], format: {} });

  it.each(["workspace", "scratch"])("never hands FFmpeg a %s path containing %%", async (where) => {
    const calls: string[] = [];
    const exec = async (file: string) => {
      calls.push(file);
      return { ...ok, stdout: probe };
    };
    const previous = process.env.TMPDIR;
    const odd = join(outside, "odd%d");
    mkdirSync(odd);
    const plain = root;
    if (where === "workspace") root = odd;
    const file = put("a.jpg", "x");
    if (where === "scratch") process.env.TMPDIR = odd;
    try {
      await expect(run({ mode: "value_proof", files: [file] }, { exec, find: async (name) => name }))
        .rejects.toThrow(/%/);
      expect(calls).not.toContain("ffmpeg");
    } finally {
      root = plain;
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  });

  it("checks the output folder again before writing", async () => {
    const file = put("projects/p1/exports/a.jpg", "x");
    const qa = join(root, "projects/p1/qa");
    const exec = async (binary: string, args: string[]) => {
      if (binary === "ffmpeg") {
        rmSync(qa, { recursive: true, force: true });
        mkdirSync(join(outside, "post/proofs"), { recursive: true });
        symlinkSync(outside, qa);
        writeFileSync(args.at(-1)!, png(2, 2));
      }
      return { ...ok, stdout: probe };
    };
    await expect(run({ mode: "value_proof", files: [file] }, { exec, find: async (name) => name }))
      .rejects.toThrow(/symlink/);
    expect(readdirSync(join(outside, "post/proofs"))).toEqual([]);
    expect(existsSync(join(root, file)) && readFileSync(join(root, file), "utf8")).toBe("x");
  });
});
