import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { QaExecResult } from "../src/qa/qa-exec.js";
import { runQaCheck } from "../src/qa/qa-runner.js";

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "qa-still-")));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}
/** 4x4 grayscale PNG, flat unless `busy`. */
function png(busy: boolean, extra: Buffer[] = []): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(4, 0);
  header.writeUInt32BE(4, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc(20, 128);
  for (let y = 0; y < 4; y += 1) rows[y * 5] = 0;
  if (busy) rows[1] = 0;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), ...extra,
    chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0)),
  ]);
}
const phys = (perMeter: number): Buffer => {
  const data = Buffer.alloc(9);
  data.writeUInt32BE(perMeter, 0);
  data.writeUInt32BE(perMeter, 4);
  data[8] = 1;
  return chunk("pHYs", data);
};
const srgb = chunk("sRGB", Buffer.from([0]));
const put = (name: string, content: Buffer | string): string => {
  writeFileSync(join(root, name), content);
  return name;
};

const ok = (over: Partial<QaExecResult> = {}): QaExecResult => ({
  ok: true, code: 0, stdout: "", stderr: "", truncated: false, timedOut: false, aborted: false, missingBinary: false, ...over,
});
function fake(sizes: Record<string, [number, number]> = {}, stats = "") {
  const calls: string[][] = [];
  const exec = async (file: string, args: string[]) => {
    calls.push(args);
    if (!file.endsWith("ffprobe")) return ok({ stderr: args.join(" ").includes("signalstats") ? stats : "" });
    const input = args.at(-1)!;
    const name = Object.keys(sizes).find((key) => input.endsWith(key));
    const [width, height] = name ? sizes[name]! : [4, 4];
    return ok({ stdout: JSON.stringify({ streams: [{ codec_type: "video", width, height }], format: {} }) });
  };
  return { calls, deps: { workspaceRoot: root, exec, find: async (name: string) => `/bin/${name}` } };
}
const codes = (result: { findings: Array<{ code: string }> }) => result.findings.map((finding) => finding.code);

describe("flat still warning", () => {
  it("warns for a single-colour PNG and stays quiet for one with detail", async () => {
    const flat = await runQaCheck({ files: [put("flat.png", png(false))] }, fake().deps);
    expect(flat.findings).toEqual([expect.objectContaining({ code: "flat-image", severity: "warning" })]);
    expect(flat.status).toBe("pass");
    expect(codes(await runQaCheck({ files: [put("busy.png", png(true))] }, fake().deps))).toEqual([]);
  });

  const stats = (spread: number) => ["Y", "U", "V"].flatMap((plane) => [
    `[Parsed_metadata_2 @ 0x1] lavfi.signalstats.${plane}MIN=100`,
    `[Parsed_metadata_2 @ 0x1] lavfi.signalstats.${plane}MAX=${100 + spread}`,
  ]).join("\n");

  it.each([[1, ["flat-image"]], [90, []]])("measures other stills through FFmpeg (spread %i)", async (spread, expected) => {
    const run = fake({}, stats(spread));
    const result = await runQaCheck({ files: [put("a.jpg", "data")] }, run.deps);
    expect(codes(result)).toEqual(expected);
  });
});

describe("print expectations", () => {
  const check = (bytes: Buffer, expect_: Record<string, unknown>, name = "a.png") =>
    runQaCheck({ files: [put(name, bytes)], expect: expect_ }, fake().deps);

  it("enforces a minimum DPI", async () => {
    expect((await check(png(true, [phys(11811)]), { dpi: 300 })).status).toBe("pass");
    for (const bytes of [png(true, [phys(2835)]), png(true)]) {
      const result = await check(bytes, { dpi: 300 });
      expect(result.status).toBe("fail");
      expect(codes(result)).toEqual(["dpi"]);
    }
  });

  it("matches the embedded colour profile", async () => {
    expect((await check(png(true, [srgb]), { colorProfile: "sRGB" })).status).toBe("pass");
    expect(codes(await check(png(true, [srgb]), { colorProfile: "FOGRA39" }))).toEqual(["color-profile"]);
    expect(codes(await check(png(true), { colorProfile: "sRGB" }))).toEqual(["color-profile"]);
  });

  it("leaves formats without a metadata reader unverified", async () => {
    const result = await check(Buffer.from("data"), { dpi: 300 }, "a.webp");
    expect(result.status).toBe("incomplete");
    expect(codes(result)).toEqual(["print-unverified"]);
  });
});

describe("set dimension consistency", () => {
  it("warns on the slides that differ from the common size", async () => {
    const files = ["1.png", "2.png", "3.png"].map((name) => put(name, png(true)));
    const result = await runQaCheck({ files }, fake({ "2.png": [1080, 1080], "1.png": [1080, 1350], "3.png": [1080, 1350] }).deps);
    expect(result.findings).toEqual([
      expect.objectContaining({ code: "dimension-mismatch", severity: "warning", asset: "2.png" }),
    ]);
    expect(result.status).toBe("pass");
  });

  it("is quiet for matching slides", async () => {
    const files = ["1.png", "2.png"].map((name) => put(name, png(true)));
    expect(codes(await runQaCheck({ files }, fake().deps))).toEqual([]);
  });
});
