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
/** iCCP chunk with the given profile name and a minimal (undescribed) ICC payload. */
const iccp = (name: string): Buffer =>
  chunk("iCCP", Buffer.concat([Buffer.from(`${name}\0\0`, "latin1"), deflateSync(Buffer.alloc(132))]));
/** iCCP chunk whose ICC payload carries `description` in its `desc` tag. */
const describedIccp = (name: string, description: string): Buffer => {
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
  return chunk("iCCP", Buffer.concat([Buffer.from(`${name}\0\0`, "latin1"), deflateSync(profile)]));
};
/** JPEG whose only ICC segment carries no parseable `desc` tag. */
function jpegUnnamedIcc(): Buffer {
  const profile = Buffer.alloc(132);
  const data = Buffer.concat([Buffer.from("ICC_PROFILE\0", "latin1"), Buffer.from([1, 1]), profile]);
  const segment = Buffer.alloc(4);
  segment.set([0xff, 0xe2]);
  segment.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), segment, data, Buffer.from([0xff, 0xd9])]);
}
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

  it("treats every standard sRGB name as the same profile", async () => {
    for (const expected of ["sRGB", "sRGB IEC61966-2.1"]) {
      expect((await check(png(true, [srgb]), { colorProfile: expected })).status).toBe("pass");
      for (const name of ["sRGB-elle-V2-srgbtrc.icc", "GIMP built-in sRGB", "sRGB built-in"]) {
        expect((await check(png(true, [iccp(name)]), { colorProfile: expected })).status).toBe("pass");
      }
    }
    // Genuinely non-sRGB profiles still block an sRGB expectation.
    for (const name of ["Display P3", "AdobeRGB", "CMYK", "FOGRA39"]) {
      expect(codes(await check(png(true, [iccp(name)]), { colorProfile: "sRGB" }))).toEqual(["color-profile"]);
    }
  });

  it("accepts Krita's PNG profile: iCCP named \"icc\" with an sRGB-elle description", async () => {
    const krita = describedIccp("icc", "sRGB-elle-V2-srgbtrc.icc");
    expect((await check(png(true, [krita]), { colorProfile: "sRGB" })).status).toBe("pass");
  });

  it("gives a PNG sRGB chunk precedence over an iCCP chunk in either order", async () => {
    const foreign = iccp("Display P3");
    for (const extra of [[srgb, foreign], [foreign, srgb]]) {
      expect((await check(png(true, extra), { colorProfile: "sRGB" })).status).toBe("pass");
    }
  });

  it("rejects linear-gamma sRGB variants for an sRGB expectation", async () => {
    for (const name of ["sRGB-elle-V2-g10.icc", "Linear sRGB"]) {
      expect(codes(await check(png(true, [iccp(name)]), { colorProfile: "sRGB" }))).toEqual(["color-profile"]);
    }
  });

  it("does not let a foreign iCCP description override a PNG sRGB chunk", async () => {
    const foreign = describedIccp("Display P3", "Display P3 profile");
    for (const extra of [[srgb, foreign], [foreign, srgb]]) {
      expect((await check(png(true, extra), { colorProfile: "sRGB" })).status).toBe("pass");
      expect(codes(await check(png(true, extra), { colorProfile: "Display P3" }))).toEqual(["color-profile"]);
    }
  });

  it("reports a JPEG ICC profile without a description as embedded but unnamed", async () => {
    const result = await check(jpegUnnamedIcc(), { colorProfile: "sRGB" }, "a.jpg");
    expect(codes(result)).toEqual(["color-profile"]);
    expect(result.findings[0]?.message).toContain("embedded ICC profile (unnamed)");
    expect(result.findings[0]?.message).not.toContain("no embedded profile");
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
