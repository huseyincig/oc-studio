import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseProbe } from "../src/qa/qa-media.js";
import { runQaCheck } from "../src/qa/qa-runner.js";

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
