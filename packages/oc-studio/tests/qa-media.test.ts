import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detectionFindings, expectationFindings, mediaKindOf, parseProbe } from "../src/qa/qa-media.js";
import { runQaCheck } from "../src/qa/qa-runner.js";
import type { QaExpect } from "../src/qa/qa-types.js";

const probe = (streams: Record<string, unknown>[], format: Record<string, unknown> = { format_name: "mov,mp4" }): string =>
  JSON.stringify({ streams, format });
const video = (extra: Record<string, unknown> = {}) => ({ codec_type: "video", width: 1920, height: 1080, ...extra });
const audio = (extra: Record<string, unknown> = {}) => ({ codec_type: "audio", ...extra });

describe("parseProbe fps", () => {
  const fpsOf = (rates: Record<string, unknown>) => parseProbe(probe([video(rates)]))?.fps;

  it("reads num/den and plain decimals, rounded to two places", () => {
    expect(fpsOf({ avg_frame_rate: "30000/1001" })).toBe(29.97);
    expect(fpsOf({ avg_frame_rate: "30/1" })).toBe(30);
    expect(fpsOf({ avg_frame_rate: "24000/1001" })).toBe(23.98);
    expect(fpsOf({ avg_frame_rate: "24" })).toBe(24);
    expect(fpsOf({ avg_frame_rate: "12.5" })).toBe(12.5);
  });

  it("falls back to r_frame_rate when the average is unusable", () => {
    expect(fpsOf({ avg_frame_rate: "0/0", r_frame_rate: "25/1" })).toBe(25);
    expect(fpsOf({ r_frame_rate: "60/1" })).toBe(60);
  });

  it.each(["0/0", "1/0", "0/1", "-30/1", "NaN", "Infinity", "30/1/1", "process.exit(1)", "1000000/1", ""])(
    "omits fps for %j", (rate) => {
      expect(parseProbe(probe([video({ avg_frame_rate: rate })]))).not.toHaveProperty("fps");
    });

  it("reports no frame rate for a still image", () => {
    const still = probe([video({ codec_name: "png", avg_frame_rate: "0/0", r_frame_rate: "25/1" })], { format_name: "png_pipe" });
    expect(parseProbe(still)).not.toHaveProperty("fps");
  });
});

describe("parseProbe codec", () => {
  it.each([
    ["h264", "H.264"], ["hevc", "H.265"], ["h265", "H.265"], ["vp9", "VP9"], ["av1", "AV1"], ["mpeg4", "MPEG-4"],
    ["prores", "ProRes"], ["png", "PNG"], ["constructor", "CONSTRUCTOR"],
  ])("formats video codec %s", (name, label) => {
    expect(parseProbe(probe([video({ codec_name: name }), audio({ codec_name: "aac" })]))?.codec).toBe(label);
  });

  it.each([
    ["aac", "AAC"], ["mp3", "MP3"], ["opus", "Opus"], ["flac", "FLAC"], ["vorbis", "Vorbis"], ["pcm_s16le", "PCM"],
  ])("formats audio codec %s", (name, label) => {
    expect(parseProbe(probe([audio({ codec_name: name }), audio({ codec_name: "other" })]))?.codec).toBe(label);
  });

  it("ignores cover art and omits an unnamed codec", () => {
    const cover = video({ codec_name: "mjpeg", disposition: { attached_pic: 1 } });
    expect(parseProbe(probe([cover, audio({ codec_name: "mp3" })]))?.codec).toBe("MP3");
    expect(parseProbe(probe([video({ codec_name: "" })]))).not.toHaveProperty("codec");
  });
});

describe("runQaCheck stream details", () => {
  it("carries fps and codec into the file result", async () => {
    const root = mkdtempSync(join(tmpdir(), "qa-media-"));
    try {
      writeFileSync(join(root, "a.mp4"), "x");
      const stdout = probe([video({ codec_name: "h264", avg_frame_rate: "30/1" })], { format_name: "mov", duration: "2" });
      const result = await runQaCheck({ files: ["a.mp4"] }, {
        workspaceRoot: root,
        find: async (name) => name,
        exec: async (file) => ({
          ok: true, code: 0, stdout: file === "ffprobe" ? stdout : "", stderr: "",
          truncated: false, timedOut: false, aborted: false, missingBinary: false,
        }),
      });
      expect(result.files[0]).toMatchObject({ fps: 30, codec: "H.264", status: "pass" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const probed = (name: string, streams: Record<string, unknown>[], expected: QaExpect, format = "mov") => {
  const stdout = probe(streams, { format_name: format, duration: "2" });
  return expectationFindings(
    { path: name, kind: mediaKindOf(name), ...parseProbe(stdout) }, expected,
  ).map((f) => [f.code, f.severity]);
};

describe("expect fps, codec and pixFmt", () => {
  it.each([
    ["30000/1001", 30], ["24000/1001", 24], ["30/1", 29.97], ["60000/1001", 60], ["24/1", 23.976],
  ])("accepts %s as %s fps", (rate, fps) => {
    expect(probed("a.mp4", [video({ avg_frame_rate: rate })], { fps })).toEqual([]);
  });

  it.each([["24/1", 30], ["25/1", 24], ["30/1", 60], ["0/0", 30]])("blocks %s against %s fps", (rate, fps) => {
    expect(probed("a.mp4", [video({ avg_frame_rate: rate })], { fps })).toEqual([["fps", "blocker"]]);
  });

  it.each([
    ["h264", "H.264"], ["h264", "h264"], ["h264", "avc1"], ["hevc", "h265"], ["hevc", "H.265"], ["hevc", "HEVC"],
    ["mpeg4", "mpeg-4"], ["vp9", "VP9"], ["prores", "ProRes"],
  ])("matches codec %s with %s", (name, codec) => {
    expect(probed("a.mp4", [video({ codec_name: name })], { codec })).toEqual([]);
  });

  it("matches audio codecs and blocks a different one", () => {
    expect(probed("a.m4a", [audio({ codec_name: "aac" })], { codec: "AAC" })).toEqual([]);
    expect(probed("a.wav", [audio({ codec_name: "pcm_s16le" })], { codec: "pcm_s16le" })).toEqual([]);
    expect(probed("a.mp4", [video({ codec_name: "vp9" })], { codec: "H.264" })).toEqual([["codec", "blocker"]]);
    expect(probed("a.mp4", [video()], { codec: "H.264" })).toEqual([["codec", "blocker"]]);
  });

  it("matches pixFmt exactly, ignoring case", () => {
    expect(probed("a.mp4", [video({ pix_fmt: "yuv420p" })], { pixFmt: "YUV420P" })).toEqual([]);
    expect(probed("a.mp4", [video({ pix_fmt: "yuv444p" })], { pixFmt: "yuv420p" })).toEqual([["pixFmt", "blocker"]]);
    expect(probed("a.wav", [audio()], { pixFmt: "yuv420p", fps: 30 })).toEqual([]);
  });

  it("applies pixFmt to stills but not fps", () => {
    expect(probed("a.png", [video({ pix_fmt: "rgb24" })], { fps: 30, pixFmt: "rgba" }, "png_pipe"))
      .toEqual([["pixFmt", "blocker"]]);
  });
});

const installed = ["ffmpeg", "ffprobe"].every((name) => {
  try { return Boolean(execFileSync(name, ["-version"])); } catch { return false; }
});

describe.skipIf(!installed)("expect alpha with real ffmpeg", () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "qa-alpha-"));
    const make = (name: string, source: string, ...args: string[]) => execFileSync(
      "ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", source, ...args, join(root, name)], { stdio: "pipe" },
    );
    const still = (name: string, source: string, pixFmt = "rgba") =>
      make(name, source, "-frames:v", "1", "-pix_fmt", pixFmt);
    still("clear.png", "color=c=red@0.5:s=32x32,format=rgba");
    still("empty.png", "color=c=red@0.0:s=32x32,format=rgba");
    still("nearly.png", "color=c=red:s=32x32,format=rgba,geq=r=255:g=0:b=0:a='if(eq(X+Y,0),254,255)'");
    still("opaque.png", "color=c=red:s=32x32,format=rgba");
    still("flat.png", "color=c=red:s=32x32", "rgb24");
    make("late.apng", "color=c=red:s=32x32:r=5:d=1,format=rgba,geq=r=255:g=0:b=0:a='if(eq(N,4),0,255)'", "-f", "apng");
  }, 60_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const alpha = async (name: string, expected: boolean) => {
    const result = await runQaCheck({ files: [name], expect: { alpha: expected } }, { workspaceRoot: root });
    // The fixtures are single colours on purpose; their advisory is asserted below.
    const codes = result.findings.map((f) => f.code).filter((code) => code !== "flat-image");
    return { codes, hasAlpha: result.files[0]!.hasAlpha, status: result.status };
  };

  it.each(["flat.png", "empty.png", "flat.jpg", "flat.webp"])("warns that %s is a flat colour", async (name) => {
    if (!name.endsWith(".png")) {
      execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-i", join(root, "flat.png"), join(root, name)], { stdio: "pipe" });
    }
    const result = await runQaCheck({ files: [name] }, { workspaceRoot: root });
    expect(result.findings.map((f) => f.code)).toEqual(["flat-image"]);
  }, 60_000);

  it.each(["clear.png", "empty.png", "nearly.png", "late.apng"])("passes transparent %s", async (name) => {
    expect(await alpha(name, true)).toEqual({ codes: [], hasAlpha: true, status: "pass" });
    expect(await alpha(name, false)).toEqual({ codes: ["alpha"], hasAlpha: true, status: "fail" });
  }, 60_000);

  it.each(["opaque.png", "flat.png"])("blocks fully opaque %s when alpha is required", async (name) => {
    expect(await alpha(name, true)).toEqual({ codes: ["alpha"], hasAlpha: false, status: "fail" });
    expect(await alpha(name, false)).toEqual({ codes: [], hasAlpha: false, status: "pass" });
  }, 60_000);
});

describe("expect alpha without proof", () => {
  const run = async (name: string, decode: { ok: boolean; truncated?: boolean }) => {
    const root = mkdtempSync(join(tmpdir(), "qa-alpha-fake-"));
    try {
      writeFileSync(join(root, name), "x");
      const stdout = probe([video({ pix_fmt: "rgba" })], { format_name: name.endsWith("png") ? "png_pipe" : "mov" });
      let decodes = 0;
      const result = await runQaCheck({ files: [name], expect: { alpha: true } }, {
        workspaceRoot: root,
        find: async (tool) => tool,
        exec: async (file) => ({
          code: 0, stdout: file === "ffprobe" ? stdout : "", stderr: "", truncated: false, timedOut: false,
          aborted: false, missingBinary: false, ...(file === "ffmpeg" && ++decodes > 1 ? decode : { ok: true }),
        }),
      });
      return [result.status, ...result.findings.map((f) => f.code)];
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it("is incomplete, never pass, when the alpha decode does not finish", async () => {
    expect(await run("a.png", { ok: false })).toEqual(["incomplete", "alpha-unverified"]);
    expect(await run("a.png", { ok: true, truncated: true })).toEqual(["incomplete", "truncated"]);
  });

  it("does not silently accept a video", async () => {
    expect(await run("a.mp4", { ok: true })).toEqual(["incomplete", "alpha-unverified"]);
  });
});

describe("detection spans", () => {
  it("keeps every span structured beside a compact location", () => {
    const lines = Array.from({ length: 200 }, (_, at) =>
      `[blackdetect @ 0x1] black_start:${at} black_end:${at}.5 black_duration:0.5`);
    lines.push("[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 7");
    const [black, freeze] = detectionFindings("a.mp4", lines.join("\n"));
    expect(black!.location).toMatch(/^0\.00s-0\.50s \(0\.50s\), .*, \+195 more$/);
    expect(black!.spans).toHaveLength(200);
    expect(black!.spans![199]).toEqual({ startSec: 199, endSec: 199.5, durationSec: 0.5 });
    expect(freeze!.spans).toEqual([{ startSec: 7 }]);
  });
});
