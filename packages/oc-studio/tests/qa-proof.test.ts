import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createContextHook } from "../src/delegation.js";
import { decodePng } from "../src/qa/proof-png.js";
import { OC_QA_PROOF_TOOL_NAME, registerQaProofTool } from "../src/qa/proof-tool.js";

let root: string;
let outside: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-proof-"));
  outside = mkdtempSync(join(tmpdir(), "qa-proof-out-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

type Pixel = [number, number, number, number];
const WHITE: Pixel = [255, 255, 255, 255];
const BLACK: Pixel = [0, 0, 0, 255];
const RED: Pixel = [255, 0, 0, 255];
const BLUE: Pixel = [0, 0, 255, 255];

/** Independent fixture encoder: 8-bit RGBA, filter 0. CRCs are zero, the pure decoder ignores them. */
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}
function png(width: number, height: number, paint: (x: number, y: number) => Pixel, extra: Buffer[] = []): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) rows.set(paint(x, y), y * (width * 4 + 1) + 1 + x * 4);
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), ...extra,
    chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0)),
  ]);
}
const solid = (width: number, height: number, color: Pixel): Buffer => png(width, height, () => color);

function put(path: string, content: Buffer | string): string {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), content);
  return path;
}
const P = "projects/p1/exports";

function tool(): any {
  const tools: any[] = [];
  registerQaProofTool({ add: (entry: unknown) => tools.push(entry) }, {
    workspaceDir: root, ctx: {}, config: createDefaultConfig(),
  });
  return tools[0];
}
const run = async (input: Record<string, unknown>, context?: Record<string, unknown>): Promise<any> =>
  (await tool().execute({ deliverable: "post", ...input }, context)).output;
const image = (output: any) => decodePng(readFileSync(join(root, output.image)))!;
const at = (raster: { width: number; data: Buffer }, x: number, y: number): number[] =>
  [...raster.data.subarray((y * raster.width + x) * 4, (y * raster.width + x) * 4 + 4)];
function count(raster: { data: Buffer }, [r, g, b]: Pixel): number {
  let found = 0;
  for (let i = 0; i < raster.data.length; i += 4) {
    if (raster.data[i] === r && raster.data[i + 1] === g && raster.data[i + 2] === b) found += 1;
  }
  return found;
}
/** Every key of the result, so no verdict can hide in a nested object. */
function keys(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, entry]) => [key, ...keys(entry)]);
}

describe("registration and guards", () => {
  it("is a direct tool with a strict schema", () => {
    const entry = tool();
    expect(entry.name).toBe(OC_QA_PROOF_TOOL_NAME);
    expect(entry.options).toEqual({ codemode: false });
    expect(entry.input).toMatchObject({ additionalProperties: false, required: ["mode", "deliverable"] });
    expect(entry.input.properties.mode.enum).toEqual([
      "contact_sheet", "compare_sheet", "detail_crops", "svg_audit", "safe_zone_overlay",
      "alpha_matte", "value_proof", "region_contrast", "print_meta",
    ]);
  });

  it.each(["build", "art-director", "copywriter"])("rejects %s", async (agent) => {
    put(`${P}/a.png`, solid(4, 4, RED));
    await expect(run({ mode: "value_proof", files: [`${P}/a.png`] }, { agent })).rejects.toThrow(/restricted/);
  });

  it("is visible only to the director and Brand Guardian", () => {
    const hook = createContextHook(createDefaultConfig());
    const visible = (agent: string): boolean => {
      const event = { agent, tools: { oc_qa_proof: { description: "q" } } };
      hook(event as never);
      return "oc_qa_proof" in event.tools;
    };
    expect(["creative-director", "brand-guardian"].map(visible)).toEqual([true, true]);
    expect(["art-director", "motion-designer", "build", ""].map(visible)).toEqual([false, false, false, false]);
  });

  it("writes evidence with source hashes under the project's qa folder and no verdict", async () => {
    const bytes = solid(8, 8, RED);
    put(`${P}/a.png`, bytes);
    const output = await run({ mode: "value_proof", files: [`${P}/a.png`] });
    expect(output.outputDir).toBe("projects/p1/qa/post/proofs");
    expect(output.image.startsWith(`${output.outputDir}/value_proof-`)).toBe(true);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect(output.sources).toEqual([expect.objectContaining({ path: `${P}/a.png`, sha256 })]);
    const manifest = JSON.parse(readFileSync(join(root, output.manifest), "utf8"));
    expect(manifest.sources[0].sha256).toBe(sha256);
    for (const key of [...keys(output), ...keys(manifest)]) expect(key).not.toMatch(/^(pass|status|verdict)$/);
    expect(existsSync(join(root, "projects/p1/qa/qa-report.json"))).toBe(false);
  });

  it("uses a flat qa folder outside projects and asks for projectDir across projects", async () => {
    put("a.png", solid(4, 4, RED));
    expect((await run({ mode: "value_proof", files: ["a.png"] })).outputDir).toBe("qa/post/proofs");
    put(`${P}/a.png`, solid(4, 4, RED));
    put("projects/p2/exports/a.png", solid(4, 4, RED));
    const files = [`${P}/a.png`, "projects/p2/exports/a.png"];
    await expect(run({ mode: "contact_sheet", files })).rejects.toThrow(/projectDir/);
    const output = await run({ mode: "contact_sheet", files, projectDir: "projects/p2" });
    expect(output.outputDir).toBe("projects/p2/qa/post/proofs");
  });

  it.each(["../x", "a/b", ".", "..", ""])("rejects deliverable %j", async (deliverable) => {
    put(`${P}/a.png`, solid(4, 4, RED));
    await expect(run({ mode: "value_proof", files: [`${P}/a.png`], deliverable })).rejects.toThrow(/deliverable/);
  });

  it("rejects escaping, symlinked and unsupported inputs", async () => {
    writeFileSync(join(outside, "x.png"), solid(4, 4, RED));
    put(`${P}/a.png`, solid(4, 4, RED));
    symlinkSync(join(outside, "x.png"), join(root, "link.png"));
    symlinkSync(join(root, P, "a.png"), join(root, "inner.png"));
    for (const file of ["../x.png", join(outside, "x.png"), "link.png", "inner.png"]) {
      await expect(run({ mode: "value_proof", files: [file] })).rejects.toThrow(/workspace|symlink/i);
    }
    put("v.mp4", "x");
    await expect(run({ mode: "value_proof", files: ["v.mp4"] })).rejects.toThrow(/still image/i);
  });

  it("never writes through a symlinked output folder", async () => {
    put(`${P}/a.png`, solid(4, 4, RED));
    symlinkSync(outside, join(root, "projects/p1/qa"));
    await expect(run({ mode: "value_proof", files: [`${P}/a.png`] })).rejects.toThrow(/symlink/i);
    expect(existsSync(join(outside, "post"))).toBe(false);
  });

  it.each([
    { mode: "nope", files: ["a.png"] }, { mode: "value_proof" }, { mode: "value_proof", files: ["a.png", "a.png"] },
    { mode: "contact_sheet", files: Array(17).fill("a.png") }, { mode: "value_proof", files: ["a.png"], crops: [] },
    { mode: "compare_sheet", candidatePath: "a.png" }, { mode: "detail_crops", files: ["a.png"] },
    { mode: "safe_zone_overlay", files: ["a.png"] },
    { mode: "safe_zone_overlay", files: ["a.png"], preset: "reels_9x16", margins: { top: 1 } },
    { mode: "region_contrast", files: ["a.png"], regions: [{ x: -1, y: 0, width: 2, height: 2 }] },
    { mode: "value_proof", files: ["a.png"], extra: 1 },
  ])("rejects invalid input %j", async (input) => {
    put("a.png", solid(4, 4, RED));
    await expect(run(input)).rejects.toThrow(/oc_qa_proof/);
  });
});

describe("sheet modes", () => {
  it("keeps swipe order in the contact sheet and adds a 240px feed strip", async () => {
    const files = [put("a.png", solid(100, 100, RED)), put("b.png", solid(100, 100, BLUE))];
    const plain = image(await run({ mode: "contact_sheet", files }));
    const output = await run({ mode: "contact_sheet", files: [...files].reverse(), feedStrip: true });
    const stripped = image(output);
    expect(stripped.height - plain.height).toBe(240);
    const first = (raster: any, color: Pixel): number => {
      for (let x = 0; x < raster.width; x += 1) {
        for (let y = 0; y < raster.height; y += 4) if (at(raster, x, y).join() === color.join()) return x;
      }
      return -1;
    };
    expect(first(plain, RED)).toBeLessThan(first(plain, BLUE));
    expect(first(stripped, BLUE)).toBeLessThan(first(stripped, RED));
    expect(output.sources.map((source: any) => source.path)).toEqual(["b.png", "a.png"]);
  });

  it("reports a diagnostic pixel difference for the compare sheet", async () => {
    const reference = put("ref.png", solid(40, 40, BLACK));
    const same = await run({ mode: "compare_sheet", referencePath: reference, candidatePath: reference });
    expect(same.metrics).toMatchObject({ meanAbsoluteDifference: 0, changedPixelRatio: 0, resized: false });
    const other = put("cand.png", solid(20, 20, WHITE));
    const output = await run({ mode: "compare_sheet", referencePath: reference, candidatePath: other });
    expect(output.metrics).toMatchObject({ meanAbsoluteDifference: 1, changedPixelRatio: 1, resized: true });
    expect(output.metrics.metricKind).toMatch(/diagnostic/);
    expect(image(output).width).toBeGreaterThan(120);
  });

  it("letterboxes a 4:5 poster against a 16:9 reference instead of stretching it", async () => {
    const reference = put("ref.png", solid(160, 90, BLACK));
    const poster = put("poster.png", solid(80, 100, RED));
    const output = await run({ mode: "compare_sheet", referencePath: reference, candidatePath: poster });
    expect(output.metrics).toMatchObject({ resized: true, letterboxed: true, aspectRatioMismatch: true });
    expect(output.notes).toContain(
      "Aspect ratios differ; the candidate is letterboxed to preserve proportions rather than stretched.");
    expect(output.notes.join(" ")).not.toMatch(/is stretched/);
    const sheet = image(output);
    // The CANDIDATE panel starts after the 240px REFERENCE cell; the poster scales to 72x90 at x=44.
    const x = 12 + 240 + 12;
    const y = 12 + 28 + 45;
    expect(at(sheet, x + 10, y)).toEqual(WHITE);
    expect(at(sheet, x + 43, y)).toEqual(WHITE);
    expect(at(sheet, x + 44, y)).toEqual(RED);
    expect(at(sheet, x + 115, y)).toEqual(RED);
    expect(at(sheet, x + 116, y)).toEqual(WHITE);
  });

  it("measures a letterboxed candidate over its fitted rectangle only", async () => {
    const reference = put("ref.png", solid(100, 100, BLACK));
    const same = put("tall.png", solid(50, 100, BLACK));
    const clear = put("clear.png", solid(50, 100, [0, 0, 0, 0]));
    const identical = await run({ mode: "compare_sheet", referencePath: reference, candidatePath: same });
    expect(identical.metrics).toMatchObject({
      meanAbsoluteDifference: 0, meanAlphaDifference: 0, changedPixelRatio: 0, fittedCoverage: 0.5,
    });
    expect(identical.notes.join(" ")).toMatch(/fitted candidate rectangle/);
    const transparent = await run({ mode: "compare_sheet", referencePath: reference, candidatePath: clear });
    expect(transparent.metrics).toMatchObject({
      meanAbsoluteDifference: 1, meanAlphaDifference: 1, changedPixelRatio: 1, fittedCoverage: 0.5,
    });
  });

  it("resizes directly when aspect ratios match within 1%", async () => {
    const reference = put("ref.png", solid(100, 100, BLACK));
    const candidate = put("cand.png", solid(201, 200, BLACK));
    const output = await run({ mode: "compare_sheet", referencePath: reference, candidatePath: candidate });
    expect(output.metrics).toMatchObject({ meanAbsoluteDifference: 0, resized: true });
    expect(output.metrics).not.toHaveProperty("letterboxed");
    expect(output.metrics).not.toHaveProperty("aspectRatioMismatch");
  });

  it("zooms crops and refuses crops outside the image", async () => {
    const file = put("a.png", png(20, 20, (x) => (x < 10 ? RED : BLUE)));
    const output = await run({ mode: "detail_crops", files: [file], crops: [{ x: 5, y: 0, width: 10, height: 10, label: "seam" }] });
    const sheet = image(output);
    expect(count(sheet, RED)).toBe(200);
    expect(count(sheet, BLUE)).toBe(200);
    await expect(run({ mode: "detail_crops", files: [file], crops: [{ x: 15, y: 0, width: 10, height: 10 }] }))
      .rejects.toThrow(/outside/);
    await expect(run({ mode: "detail_crops", files: [file], crops: [{ x: 0, y: 0, width: 5, height: 5, zoom: 3 }] }))
      .rejects.toThrow(/zoom/);
  });

  it("says how to get stills when a contact sheet is given a video", async () => {
    put("v.mp4", "x");
    await expect(run({ mode: "contact_sheet", files: ["v.mp4"] }))
      .rejects.toThrow(/still image \(PNG\/JPEG\/WebP.*extract video frame PNGs first via FFmpeg or hyperframes measure/);
  });

  it("shows the cap arithmetic when a zoomed crop is too large", async () => {
    const file = put("big.png", solid(1001, 1000, RED));
    await expect(run({ mode: "detail_crops", files: [file], crops: [{ x: 0, y: 0, width: 1001, height: 1000 }] }))
      .rejects.toThrow(/2002x2000.*4\.004 MP.*4,000,000.*1001 x 1000 x 2\^2.*1 MP source crop at zoom 2/);
  });

  it("documents still-only input and the zoom cap in the schema", () => {
    const { mode, files, crops } = tool().input.properties;
    expect(mode.description).toMatch(/still images/i);
    expect(files.description).toMatch(/still images/i);
    expect(crops.description).toMatch(/4 MP.*1 MP/);
  });

  it("tints only the unsafe margins of a proof copy", async () => {
    const source = solid(100, 100, WHITE);
    const file = put("a.png", source);
    const output = await run({ mode: "safe_zone_overlay", files: [file], margins: { top: 0.1, bottom: 20 } });
    const proof = image(output);
    expect([proof.width, proof.height]).toEqual([100, 100]);
    expect(at(proof, 50, 50)).toEqual(WHITE);
    expect(at(proof, 50, 2)).not.toEqual(WHITE);
    expect(at(proof, 50, 90)).not.toEqual(WHITE);
    expect(output.metrics.zones[0].insetsPx).toEqual({ top: 10, right: 0, bottom: 20, left: 0 });
    expect(readFileSync(join(root, file))).toEqual(source);
  });

  it.each([
    ["instagram_4x5", 1], ["reels_9x16", 1], ["youtube_16x9", 1], ["print_a4_bleed", 2],
  ])("knows the %s preset", async (preset, zones) => {
    const file = put("a.png", solid(108, 192, WHITE));
    const output = await run({ mode: "safe_zone_overlay", files: [file], preset });
    expect(output.metrics.zones).toHaveLength(zones);
  });

  it("measures alpha edges on four backgrounds", async () => {
    const hard = put("hard.png", png(20, 20, (x) => (x < 10 ? RED : [0, 0, 0, 0])));
    const soft = put("soft.png", png(20, 20, (x) => (x < 9 ? RED : x === 9 ? [255, 0, 0, 128] : [0, 0, 0, 0])));
    const opaque = put("opaque.png", solid(20, 20, RED));
    const output = await run({ mode: "alpha_matte", files: [hard] });
    expect(output.metrics).toMatchObject({ hasAlpha: true, semiTransparentEdgeRatio: 0 });
    expect((await run({ mode: "alpha_matte", files: [soft] })).metrics.semiTransparentEdgeRatio).toBe(1);
    expect((await run({ mode: "alpha_matte", files: [opaque] })).metrics.hasAlpha).toBe(false);
    const sheet = image(output);
    for (const color of [BLACK, WHITE, [255, 0, 255, 255] as Pixel]) expect(count(sheet, color)).toBeGreaterThan(100);
  });
});

describe("measurement modes", () => {
  it("renders grayscale values with luminance statistics", async () => {
    const file = put("a.png", png(20, 10, (x) => (x < 10 ? BLACK : WHITE)));
    const output = await run({ mode: "value_proof", files: [file] });
    expect(output.metrics).toMatchObject({ min: 0, max: 1, mean: 0.5, p5: 0, p95: 1, dynamicRange: 1 });
    const colored = image(await run({ mode: "value_proof", files: [put("r.png", solid(4, 4, RED))] }));
    const [r, g, b] = at(colored, 1, 1);
    expect([g, b]).toEqual([r, r]);
  });

  it("measures WCAG contrast inside a region", async () => {
    const text = (x: number, y: number): boolean => x >= 10 && x < 20 && y >= 10 && y < 20;
    const strong = put("a.png", png(40, 40, (x, y) => (text(x, y) ? BLACK : WHITE)));
    const weak = put("b.png", png(40, 40, (x, y) => (text(x, y) ? [170, 170, 170, 255] : WHITE)));
    const regions = [{ x: 0, y: 0, width: 30, height: 30, label: "cta" }];
    const [good] = (await run({ mode: "region_contrast", files: [strong], regions })).metrics.regions;
    expect(good).toMatchObject({ label: "cta", worstRatio: 21, p10Ratio: 21, passesAA: true, passesAALarge: true });
    const [bad] = (await run({ mode: "region_contrast", files: [weak], regions })).metrics.regions;
    expect(bad.p10Ratio).toBeCloseTo(2.32, 1);
    expect(bad).toMatchObject({ passesAA: false, passesAALarge: false });
    const [flat] = (await run({
      mode: "region_contrast", files: [strong], regions: [{ x: 30, y: 30, width: 5, height: 5 }],
    })).metrics.regions;
    expect(flat).toMatchObject({ worstRatio: 1, flat: true });
  });

  const gray = (value: number): Pixel => [value, value, value, 255];
  const measureRegion = async (file: string, width: number, height: number): Promise<any> =>
    (await run({ mode: "region_contrast", files: [file], regions: [{ x: 0, y: 0, width, height }] })).metrics.regions[0];

  it("separates near-black lettering from a near-black ground", async () => {
    const file = put("a.png", png(40, 40, (x, y) => gray(x >= 10 && x < 20 && y >= 10 && y < 20 ? 13 : 10)));
    const region = await measureRegion(file, 40, 40);
    expect(region.flat).toBe(false);
    expect(region).toMatchObject({ passesAA: false, passesAALarge: false });
  });

  it("is not fooled into a pass by a small highlight on a dark ground", async () => {
    const file = put("a.png", png(100, 100, (x, y) => gray(y < 1 ? 255 : y >= 40 && y < 59 ? 85 : 8)));
    const region = await measureRegion(file, 100, 100);
    expect(region.p10Ratio).toBeCloseTo(2.69, 1);
    expect(region).toMatchObject({ passesAA: false, passesAALarge: false });
  });

  it("reads the ring around lettering apart from a distant bright, feathered corner", async () => {
    const lettering = (x: number, y: number): boolean => x >= 15 && x < 55 && y >= 20 && y < 40;
    const ground = (x: number): number => Math.round(34 + Math.min(1, Math.max(0, (x - 66) / 8)) * 76);
    const soft = await measureRegion(
      put("soft.png", png(100, 60, (x, y) => gray(lettering(x, y) ? 255 : ground(x)))), 100, 60,
    );
    expect(soft.localRingP25Ratio).toBeCloseTo(15.91, 1);
    expect(soft.p10Ratio).toBeLessThan(6);
    expect(soft.backgroundSpread).toBeGreaterThan(0.08);
    const flat = await measureRegion(
      put("flat.png", png(100, 60, (x, y) => gray(lettering(x, y) ? 255 : 34))), 100, 60,
    );
    expect(flat).toMatchObject({ backgroundSpread: 0, localRingP25Ratio: flat.p10Ratio });
  });

  it("falls back to p10Ratio without a ring and keeps the WCAG limits exact", async () => {
    const tight = await measureRegion(
      put("a.png", png(20, 20, (x, y) => (x >= 2 && x < 10 && y >= 2 && y < 18 ? BLACK : WHITE))), 12, 20,
    );
    expect(tight.localRingP25Ratio).toBe(tight.p10Ratio);
    const on = async (value: number): Promise<any> => measureRegion(
      put(`w${value}.png`, png(30, 30, (x, y) => (x >= 10 && x < 20 && y >= 10 && y < 20 ? gray(value) : WHITE))), 30, 30,
    );
    expect(await on(118)).toMatchObject({ passesAA: true, passesAALarge: true });
    expect(await on(119)).toMatchObject({ passesAA: false, passesAALarge: true });
    expect(await on(148)).toMatchObject({ passesAA: false, passesAALarge: true });
    expect(await on(150)).toMatchObject({ passesAA: false, passesAALarge: false });
  });

  it.each([[10, false], [60, true]])("asks for region_contrast only when text at x=%i sits over a raster", async (x, over) => {
    const file = put("a.svg", `<svg viewBox="0 0 100 100"><image x="50" y="0" width="50" height="100" href="a.png"/>`
      + `<text x="${x}" y="50">Hi</text></svg>`);
    const output = await run({ mode: "svg_audit", files: [file] });
    expect(output.metrics.textOverRaster).toBe(over ? 1 : 0);
    expect(output.notes.join(" ").includes("region_contrast")).toBe(over);
  });

  it("audits SVG structure and craft without rendering", async () => {
    const embedded = solid(300, 300, RED).toString("base64");
    const file = put("design/a.svg", `<?xml version="1.0"?>
      <!-- <text>ignored</text> -->
      <svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">
        <defs><rect x="-500" y="0" width="10" height="10"/></defs>
        <style>.a { font-family: 'Inter', sans-serif; }</style>
        <image x="0" y="0" width="600" height="600" href="data:image/png;base64,${embedded}"/>
        <g transform="translate(900, 0)"><rect width="200" height="50"/></g>
        <text x="100" y="100" style="font-family: Fraunces">Hi</text>
        <text x="900" y="900" font-family="Inter">Far</text>
        <foreignObject width="10" height="10"/>
      </svg>`);
    const output = await run({ mode: "svg_audit", files: [file] });
    expect(output.image).toBeUndefined();
    expect(output.metrics).toMatchObject({
      viewBox: [0, 0, 1000, 1000], foreignObjectCount: 1, textElementCount: 2,
      images: { count: 1, embeddedCount: 1, embeddedBytes: Buffer.from(embedded, "base64").length },
    });
    expect(output.metrics.images.items[0]).toMatchObject({ pixelWidth: 300, effectivePpi: 48 });
    expect(output.metrics.fontFamilies).toEqual(expect.arrayContaining(["Inter", "sans-serif", "Fraunces"]));
    expect(output.metrics.boundsOverflow).toEqual([expect.objectContaining({ element: "rect" })]);
    expect(output.metrics.textOverRaster).toBe(1);
    expect(output.notes.join(" ")).toMatch(/contrast/i);
  });

  it("does not read linked rasters outside the workspace", async () => {
    writeFileSync(join(outside, "x.png"), solid(4, 4, RED));
    const file = put("a.svg", `<svg viewBox="0 0 10 10"><image width="10" height="10" href="${join(outside, "x.png")}"/></svg>`);
    const output = await run({ mode: "svg_audit", files: [file] });
    expect(output.metrics.images.items[0]).toMatchObject({ source: "outside-workspace" });
    expect(output.metrics.images.items[0]).not.toHaveProperty("pixelWidth");
  });

  it("reads PNG, JPEG and PDF print metadata", async () => {
    const phys = Buffer.alloc(9);
    phys.writeUInt32BE(11811, 0);
    phys.writeUInt32BE(11811, 4);
    phys[8] = 1;
    const iccp = Buffer.concat([Buffer.from("Coated FOGRA39\0\0", "latin1"), deflateSync(Buffer.alloc(132))]);
    const pngFile = put("a.png", png(4, 4, () => RED, [chunk("pHYs", phys), chunk("iCCP", iccp)]));
    expect((await run({ mode: "print_meta", files: [pngFile] })).metrics).toMatchObject({
      format: "png", width: 4, height: 4, dpiX: 300, dpiY: 300, colorProfile: "Coated FOGRA39",
    });

    const jfif = Buffer.from("ffd8ffe000104a46494600010101012c012c0000ffc0000b080002000301011100ffda0002ffd9", "hex");
    const jpeg = put("a.jpg", jfif);
    expect((await run({ mode: "print_meta", files: [jpeg] })).metrics).toMatchObject({
      format: "jpeg", width: 3, height: 2, dpiX: 300, iccProfile: false,
    });

    const packed = deflateSync(Buffer.from("7 0 << /Type /Page /Parent 2 0 R >>", "latin1"));
    const pdf = put("a.pdf", Buffer.concat([
      Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Pages /MediaBox [0 0 612 859.89] /TrimBox [8.5 8.5 603.5 851.39] >>\nendobj\n" +
        "3 0 obj\n<< /Type /Page >>\nendobj\n4 0 obj\n<< /Type /Font /BaseFont /ABCDEF+Inter-Bold >>\nendobj\n" +
        `5 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`, "latin1"),
      packed,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]));
    const meta = (await run({ mode: "print_meta", files: [pdf] })).metrics;
    expect(meta).toMatchObject({ format: "pdf", pageCount: 2, fonts: ["ABCDEF+Inter-Bold"] });
    expect(meta.boxes.MediaBox).toEqual([expect.objectContaining({ widthPt: 612, widthMm: 215.9 })]);
    expect(meta.boxes.TrimBox[0].widthPt).toBe(595);
  });

  it("writes byte-identical evidence for identical input", async () => {
    const file = put("a.png", solid(8, 8, RED));
    const first = await run({ mode: "value_proof", files: [file] });
    const bytes = [first.image, first.manifest].map((path: string) => readFileSync(join(root, path)));
    const second = await run({ mode: "value_proof", files: [file] });
    expect([second.image, second.manifest].map((path: string) => readFileSync(join(root, path)))).toEqual(bytes);
  });

  it("writes a PNG with valid chunk checksums", async () => {
    const output = await run({ mode: "value_proof", files: [put("a.png", solid(8, 8, RED))] });
    const bytes = readFileSync(join(root, output.image));
    const crc = (data: Buffer): number => {
      let value = 0xffffffff;
      for (const byte of data) {
        value ^= byte;
        for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
      }
      return (value ^ 0xffffffff) >>> 0;
    };
    const idat: Buffer[] = [];
    for (let offset = 8; offset < bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      expect(bytes.readUInt32BE(offset + 8 + length)).toBe(crc(bytes.subarray(offset + 4, offset + 8 + length)));
      if (bytes.toString("latin1", offset + 4, offset + 8) === "IDAT") idat.push(bytes.subarray(offset + 8, offset + 8 + length));
      offset += 12 + length;
    }
    expect(inflateSync(Buffer.concat(idat)).length).toBe((8 * 4 + 1) * 8);
  });
});

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasFfmpeg)("real FFmpeg decoding", () => {
  it("decodes a JPEG input and accepts the proof PNG", async () => {
    const source = put("a.png", solid(32, 16, RED));
    execFileSync("ffmpeg", ["-v", "error", "-i", join(root, source), join(root, "a.jpg")]);
    const output = await run({ mode: "value_proof", files: ["a.jpg"] });
    expect(output.sources[0]).toMatchObject({ width: 32, height: 16 });
    execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", join(root, output.image), "-f", "null", "-"]);
  });
});
