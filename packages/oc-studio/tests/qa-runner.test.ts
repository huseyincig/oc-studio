import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBounded } from "../src/qa/qa-exec.js";
import type { QaExecResult } from "../src/qa/qa-exec.js";
import { hashFile } from "../src/qa/qa-hash.js";
import { imageDecodeArgs } from "../src/qa/qa-media.js";
import { runQaCheck } from "../src/qa/qa-runner.js";

vi.mock("../src/qa/qa-hash.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/qa/qa-hash.js")>();
  return { ...actual, hashFile: vi.fn(actual.hashFile) };
});

let root: string;
let outside: string;
beforeEach(() => {
  // macOS tmpdir() is a symlink; the runner hands tools the canonical path.
  root = realpathSync(mkdtempSync(join(tmpdir(), "qa-run-")));
  outside = mkdtempSync(join(tmpdir(), "qa-out-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const ok = (over: Partial<QaExecResult> = {}): QaExecResult => ({
  ok: true, code: 0, stdout: "", stderr: "", truncated: false, timedOut: false,
  aborted: false, missingBinary: false, ...over,
});
const video = { codec_type: "video", width: 1920, height: 1080 };
const audio = { codec_type: "audio" };
const probeJson = (streams: unknown[], duration = "10.0") => JSON.stringify({ streams, format: { duration } });

interface Call { file: string; args: string[] }
function fake(probe: Partial<QaExecResult> = {}, decode: Partial<QaExecResult> = {}, streams: unknown[] = [video, audio]) {
  const calls: Call[] = [];
  const exec = async (file: string, args: string[]) => {
    calls.push({ file, args });
    return file.endsWith("ffprobe") ? ok({ stdout: probeJson(streams), ...probe }) : ok(decode);
  };
  return { calls, exec, find: async (name: string) => `/bin/${name}` };
}
const put = (name: string, content = "data"): string => {
  writeFileSync(join(root, name), content);
  return name;
};

describe("argv and path safety", () => {
  it("uses absolute file: inputs, protocol and format whitelists, and applicable filters", async () => {
    const { calls, exec, find } = fake();
    const result = await runQaCheck({ files: [put("a b.mp4")] }, { workspaceRoot: root, exec, find });
    expect(result.status).toBe("pass");
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.args).toContain(`file:${join(root, "a b.mp4")}`);
      expect(call.args[call.args.indexOf("-protocol_whitelist") + 1]).toBe("file,pipe");
      const formats = call.args[call.args.indexOf("-format_whitelist") + 1]!.split(",");
      expect(formats).toEqual(expect.arrayContaining(["apng", "webp_anim"]));
      for (const banned of ["concat", "hls", "dash"]) expect(formats).not.toContain(banned);
    }
    const decode = calls[1]!.args;
    expect(decode).toContain("-nostdin");
    expect(decode).toContain("blackdetect=d=0.5,freezedetect=d=2");
    expect(decode).toContain("silencedetect=d=2");
    expect(decode.slice(-3)).toEqual(["-f", "null", "-"]);
  });

  it("omits filters for absent streams and decodes images as a single unfiltered frame", async () => {
    const onlyAudio = fake({}, {}, [audio, { ...video, disposition: { attached_pic: 1 } }]);
    await runQaCheck({ files: [put("a.mp3")] }, { workspaceRoot: root, ...onlyAudio });
    expect(onlyAudio.calls[1]!.args).not.toContain("-vf");
    expect(onlyAudio.calls[1]!.args).toContain("-af");
    const image = fake({}, { stderr: "[blackdetect @ 0x1] black_start:0 black_end:2" }, [video]);
    const result = await runQaCheck({ files: [put("a.png")] }, { workspaceRoot: root, ...image });
    expect(image.calls).toHaveLength(2);
    const decode = image.calls[1]!.args;
    expect(decode[decode.indexOf("-frames:v") + 1]).toBe("1");
    expect(decode).toContain("-xerror");
    expect(decode).not.toContain("-vf");
    expect(decode).not.toContain("-af");
    expect(result.findings).toEqual([]);
  });

  it.each([
    ["gif", {}], ["apng", {}], ["webp_anim", {}], ["png_pipe", { nb_frames: "3" }],
  ] as const)("decodes every frame of an animated image: %s %o", async (format_name, extra) => {
    const stdout = JSON.stringify({ streams: [{ ...video, ...extra }], format: { format_name } });
    const deps = fake({ stdout }, {}, [video]);
    expect((await runQaCheck({ files: [put("a.png")] }, { workspaceRoot: root, ...deps })).status).toBe("pass");
    expect(deps.calls[1]!.args).not.toContain("-frames:v");
  });

  it("blocks an image ffmpeg cannot decode, with probe limits", async () => {
    const limits: Array<{ timeoutMs: number; maxBytes: number }> = [];
    const base = fake({}, { ok: false, code: 1 }, [video]);
    const exec = async (file: string, args: string[], opts: { timeoutMs: number; maxBytes: number }) => {
      limits.push({ timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes });
      return base.exec(file, args);
    };
    const result = await runQaCheck({ files: [put("a.png")] }, { workspaceRoot: root, exec, find: base.find });
    expect(result.status).toBe("fail");
    expect(result.findings).toEqual([expect.objectContaining({ code: "decode-failed", severity: "blocker" })]);
    expect(limits).toEqual(Array(2).fill({ timeoutMs: 30_000, maxBytes: 1024 * 1024 }));
  });

  it("skips decoding images above 64 MP and keeps expectation blockers", async () => {
    const huge = fake({}, {}, [{ codec_type: "video", width: 8001, height: 8000 }]);
    const result = await runQaCheck(
      { files: [put("a.png")], expect: { width: 100 } }, { workspaceRoot: root, ...huge },
    );
    expect(huge.calls).toHaveLength(1);
    expect(result.files[0]!.status).toBe("fail");
    expect(result.findings.map((f) => f.code)).toContain("too-large");
    const plain = await runQaCheck({ files: ["a.png"] }, { workspaceRoot: root, ...huge });
    expect(plain.status).toBe("incomplete");
    expect(plain.findings).toEqual([expect.objectContaining({ code: "too-large", severity: "warning" })]);
    const limit = fake({}, {}, [{ codec_type: "video", width: 8000, height: 8000 }]);
    expect((await runQaCheck({ files: ["a.png"] }, { workspaceRoot: root, ...limit })).status).toBe("pass");
  });

  it.each([
    "[webp @ 0x1] skipping unsupported chunk: ANIM",
    "[webp @ 0x1] VP8X is not implemented. Update your FFmpeg version.",
    "Decoder (codec av1) not found for input stream #0:0",
  ])("marks an unsupported image decoder as incomplete: %s", async (stderr) => {
    const deps = fake({}, { ok: false, code: 1, stderr }, [video]);
    const result = await runQaCheck({ files: [put("a.webp")] }, { workspaceRoot: root, ...deps });
    expect(result.status).toBe("incomplete");
    expect(result.findings).toEqual([expect.objectContaining({ code: "unsupported-decoder", severity: "warning" })]);
  });

  it("does not read the file path in stderr as an unsupported feature", async () => {
    const name = put("unsupported.png");
    const stderr = `file:${join(root, name)}: Invalid data found when processing input`;
    const result = await runQaCheck(
      { files: [name] }, { workspaceRoot: root, ...fake({}, { ok: false, code: 1, stderr }, [video]) },
    );
    expect(result.findings.map((f) => f.code)).toEqual(["decode-failed"]);
  });

  it("rejects % names, symlink escapes, leaf symlinks and traversal", async () => {
    const deps = { workspaceRoot: root, ...fake() };
    await expect(runQaCheck({ files: [put("frame%03d.png")] }, deps)).rejects.toThrow(/%/);
    writeFileSync(join(outside, "secret.mp4"), "x");
    symlinkSync(join(outside, "secret.mp4"), join(root, "link.mp4"));
    await expect(runQaCheck({ files: ["link.mp4"] }, deps)).rejects.toThrow(/outside the workspace/i);
    put("real.mp4");
    symlinkSync(join(root, "real.mp4"), join(root, "inner.mp4"));
    await expect(runQaCheck({ files: ["inner.mp4"] }, deps)).rejects.toThrow(/symlink/i);
    await expect(runQaCheck({ files: ["../x.mp4"] }, deps)).rejects.toThrow(/outside the workspace/i);
    expect(deps.calls).toHaveLength(0);
  });

  it("blocks playlist files without running ffmpeg", async () => {
    const deps = { workspaceRoot: root, ...fake() };
    const result = await runQaCheck({ files: [put("x.m3u8"), put("y.ffconcat")] }, deps);
    expect(result.status).toBe("fail");
    expect(result.findings.map((finding) => finding.code)).toEqual(["playlist", "playlist"]);
    expect(deps.calls).toHaveLength(0);
  });
});

describe("findings and status", () => {
  const detections = [
    "[blackdetect @ 0x1] black_start:0 black_end:2 black_duration:2",
    "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 3.5",
    "[silencedetect @ 0x3] silence_start: -0.01",
    "    title           : silence_start: 99",
  ].join("\n");

  it("reports black, freeze and silence as warnings that still pass", async () => {
    const result = await runQaCheck({ files: [put("a.mp4")] }, { workspaceRoot: root, ...fake({}, { stderr: detections }) });
    expect(result.status).toBe("pass");
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual([["black", "warning"], ["freeze", "warning"], ["silence", "warning"]]);
    expect(result.findings[2]!.location).not.toContain("99");
    for (const finding of result.findings) expect(finding).toMatchObject({ source: "oc_qa_check", asset: "a.mp4" });
  });

  const spans = async (lines: string[]) => {
    const result = await runQaCheck({ files: [put("a.mp4")] }, { workspaceRoot: root, ...fake({}, { stderr: lines.join("\n") }) });
    expect(result.status).toBe("pass");
    return result.findings.map((f) => [f.code, f.location]);
  };

  it("reports paired start, end and duration spans", async () => {
    expect(await spans([
      "[blackdetect @ 0x1] black_start:0 black_end:1.2 black_duration:1.2",
      "[blackdetect @ 0x1] black_start:8 black_end:10 black_duration:2",
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 3.5",
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_duration: 2.5",
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_end: 6",
      "[silencedetect @ 0x3] silence_start: -0.01",
      "[silencedetect @ 0x3] silence_end: 4.5 | silence_duration: 4.51",
      "    title           : silence_end: 99 | silence_duration: 99",
    ])).toEqual([
      ["black", "0.00s-1.20s (1.20s), 8.00s-10.00s (2.00s)"],
      ["freeze", "3.50s-6.00s (2.50s)"],
      ["silence", "0.00s-4.50s (4.51s)"],
    ]);
  });

  it("falls back to the start alone and lists at most five spans", async () => {
    expect(await spans([
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 7",
      ...[0, 1, 2, 3, 4, 5].map((at) => `[silencedetect @ 0x3] silence_start: ${at}`),
    ])).toEqual([
      ["freeze", "7.00s"],
      ["silence", "0.00s, 1.00s, 2.00s, 3.00s, 4.00s, +1 more"],
    ]);
  });

  it("says how many spans the location omits", async () => {
    const lines = [0, 1, 2, 3, 4, 5, 6].map((at) => `[blackdetect @ 0x1] black_start:${at} black_end:${at}.5 black_duration:0.5`);
    expect(await spans(lines)).toEqual([["black", expect.stringMatching(/^0\.00s-0\.50s \(0\.50s\), .*4\.50s \(0\.50s\), \+2 more$/)]]);
  });

  it("turns expect mismatches and missing streams into blockers", async () => {
    const result = await runQaCheck(
      { files: [put("a.mp4")], expect: { width: 1080, height: 1920, minDurationSec: 20, maxDurationSec: 5, audio: true } },
      { workspaceRoot: root, ...fake({}, {}, [video]) },
    );
    expect(result.status).toBe("fail");
    expect(result.findings.filter((f) => f.severity === "blocker").map((f) => f.code))
      .toEqual(["width", "height", "min-duration", "max-duration", "audio"]);
    const noAudio = await runQaCheck({ files: [put("a.wav")] }, { workspaceRoot: root, ...fake({}, {}, [video]) });
    expect(noAudio.findings.map((f) => f.code)).toContain("missing-stream");
  });

  it("records stream details and blocks fps, codec and pixFmt mismatches", async () => {
    const stream = { ...video, codec_name: "h264", pix_fmt: "yuv420p", avg_frame_rate: "24/1" };
    const run = (expected: Record<string, unknown>) => runQaCheck(
      { files: [put("a.mp4")], expect: expected }, { workspaceRoot: root, ...fake({}, {}, [stream, audio]) },
    );
    const good = await run({ fps: 24, codec: "avc1", pixFmt: "yuv420p" });
    expect(good.status).toBe("pass");
    expect(good.files[0]).toMatchObject({ fps: 24, codec: "H.264", pixFmt: "yuv420p" });
    const bad = await run({ fps: 30, codec: "vp9", pixFmt: "yuv444p" });
    expect(bad.status).toBe("fail");
    expect(bad.findings.map((f) => [f.code, f.severity])).toEqual(["codec", "pixFmt", "fps"].map((c) => [c, "blocker"]));
  });

  it.each([true, false])("leaves AVIF alpha %s unverified when the primary stream is opaque", async (alpha) => {
    const deps = fake({}, {}, [{ ...video, codec_name: "av1", pix_fmt: "yuv420p" }, { ...video, pix_fmt: "gray" }]);
    const result = await runQaCheck({ files: [put("a.AVIF")], expect: { alpha } }, { workspaceRoot: root, ...deps });
    expect(result.status).toBe("incomplete");
    expect(result.findings).toEqual([expect.objectContaining({
      code: "alpha-unverified", severity: "warning",
      message: "AVIF auxiliary alpha streams are not verified by primary-stream inspection.",
    })]);
    expect(result.files[0]).not.toHaveProperty("hasAlpha");
    expect(deps.calls).toHaveLength(2);
  });

  const alphaOnVideo = (alpha: boolean, over: Record<string, unknown>, name = "a.mp4") =>
    runQaCheck(
      { files: [put(name)], expect: { alpha } },
      { workspaceRoot: root, ...fake({}, {}, [{ ...video, codec_name: "h264", ...over }, audio]) },
    );

  it.each(["yuv420p", "yuvj420p", "yuv422p", "yuv444p", "yuv420p10le", "nv12", "rgb24", "bgr24"])(
    "accepts alpha: false on an opaque %s video",
    async (pix_fmt) => {
      const result = await alphaOnVideo(false, { pix_fmt });
      expect(result.status).toBe("pass");
      expect(result.findings).toEqual([]);
      expect(result.files[0]!.hasAlpha).toBe(false);
    },
  );

  it.each([
    [true, { pix_fmt: "yuv420p" }],
    [false, { pix_fmt: "yuva444p10le" }],
    [false, { pix_fmt: "pal8" }],
    [false, {}],
    // VP8/VP9 keep alpha in a side stream: ffprobe still says yuv420p.
    [false, { pix_fmt: "yuv420p", tags: { alpha_mode: "1" } }],
    [false, { pix_fmt: "yuv420p", tags: { ALPHA_MODE: "1" } }],
  ] as const)("leaves video alpha: %s unverified for %o", async (alpha, over) => {
    const result = await alphaOnVideo(alpha, over);
    expect(result.status).toBe("incomplete");
    expect(result.findings).toEqual([expect.objectContaining({
      code: "alpha-unverified", severity: "warning",
      message: "Transparency is only verified for images (omit expect.alpha for standard video files).",
    })]);
    expect(result.files[0]).not.toHaveProperty("hasAlpha");
  });

  const videoStreams = (streams: unknown[]) =>
    runQaCheck(
      { files: [put("a.mov")], expect: { alpha: false } },
      { workspaceRoot: root, ...fake({}, {}, streams) },
    );
  const opaque = { ...video, codec_name: "h264", pix_fmt: "yuv420p" };

  it.each([
    // Apple HEVC-with-alpha looks opaque to ffprobe and carries no tag.
    ["HEVC yuv420p", [{ ...opaque, codec_name: "hevc" }, audio]],
    ["HEVC yuv420p10le", [{ ...opaque, codec_name: "hevc", pix_fmt: "yuv420p10le" }, audio]],
    ["a secondary gray track", [opaque, { ...opaque, pix_fmt: "gray" }, audio]],
  ] as const)("fails closed on alpha: false for %s", async (_name, streams) => {
    const result = await videoStreams([...streams]);
    expect(result.status).toBe("incomplete");
    expect(result.findings).toEqual([expect.objectContaining({ code: "alpha-unverified", severity: "warning" })]);
    expect(result.files[0]).not.toHaveProperty("hasAlpha");
  });

  it("does not count cover art as a second video stream", async () => {
    const cover = { ...video, codec_name: "mjpeg", pix_fmt: "yuvj420p", disposition: { attached_pic: 1 } };
    const result = await videoStreams([opaque, cover, audio]);
    expect(result.status).toBe("pass");
    expect(result.files[0]!.hasAlpha).toBe(false);
  });

  it("passes an AVIF without an alpha expectation", async () => {
    const deps = fake({}, {}, [{ ...video, pix_fmt: "yuv420p" }]);
    expect((await runQaCheck({ files: [put("a.avif")] }, { workspaceRoot: root, ...deps })).status).toBe("pass");
  });

  it("uses display dimensions for rotated video", async () => {
    const rotated = { ...video, side_data_list: [{ rotation: -90 }] };
    const result = await runQaCheck(
      { files: [put("a.mov")], expect: { width: 1080, height: 1920 } },
      { workspaceRoot: root, ...fake({}, {}, [rotated, audio]) },
    );
    expect(result.status).toBe("pass");
  });

  it("blocks missing and unreadable files", async () => {
    const missing = await runQaCheck({ files: ["gone.mp4"] }, { workspaceRoot: root, ...fake() });
    expect(missing.status).toBe("fail");
    expect(missing.findings[0]).toMatchObject({ code: "missing-file", severity: "blocker" });
    expect(missing.files[0]!.sha256).toBeUndefined();
    const broken = await runQaCheck({ files: [put("a.mp4")] }, { workspaceRoot: root, ...fake({ ok: false, code: 1 }) });
    expect(broken.findings[0]).toMatchObject({ code: "unreadable", severity: "blocker" });
    const decode = await runQaCheck({ files: ["a.mp4"] }, { workspaceRoot: root, ...fake({}, { ok: false, code: 1 }) });
    expect(decode.findings[0]).toMatchObject({ code: "decode-failed", severity: "blocker" });
  });

  it.each([
    ["missing binary", { ok: false, code: null, missingBinary: true }],
    ["timeout", { ok: false, code: null, timedOut: true }],
    ["truncated", { truncated: true }],
  ] as const)("is incomplete, never pass, on %s", async (_label, over) => {
    put("a.mp4");
    for (const deps of [fake(over), fake({}, over)]) {
      const result = await runQaCheck({ files: ["a.mp4"] }, { workspaceRoot: root, ...deps });
      expect(result.status).toBe("incomplete");
    }
  });

  it("is incomplete when ffprobe cannot be found", async () => {
    const result = await runQaCheck({ files: [put("a.mp4")] }, { workspaceRoot: root, ...fake(), find: async () => undefined });
    expect(result.status).toBe("incomplete");
    expect(result.files[0]!.sha256).toBeDefined();
  });

  it("drops the proof when bytes change mid-check", async () => {
    put("a.mp4");
    const base = fake();
    const exec = async (file: string, args: string[]) => {
      if (file.endsWith("ffmpeg")) writeFileSync(join(root, "a.mp4"), "changed");
      return base.exec(file, args);
    };
    const result = await runQaCheck({ files: ["a.mp4"] }, { workspaceRoot: root, exec, find: base.find });
    expect(result.status).toBe("incomplete");
    expect(result.files[0]!.sha256).toBeUndefined();
    expect(result.findings.map((f) => f.code)).toContain("changed-during-check");
  });

  it("only hashes non-media files without a container check", async () => {
    const deps = { workspaceRoot: root, ...fake() };
    const result = await runQaCheck({ files: [put("a.json"), put("b.md"), put("c.html"), "a.json"] }, deps);
    expect(result.status).toBe("incomplete");
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual(Array(3).fill(["hash-only", "warning"]));
    expect(result.files.map((f) => f.path)).toEqual(["a.json", "b.md", "c.html"]);
    expect(result.files[0]).toMatchObject({
      kind: "other", status: "incomplete", sizeBytes: 4, sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(deps.calls).toHaveLength(0);
  });

  it("blocks empty files of every kind", async () => {
    const deps = { workspaceRoot: root, ...fake() };
    const result = await runQaCheck({ files: [put("a.mp4", ""), put("a.svg", "")] }, deps);
    expect(result.status).toBe("fail");
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual(Array(2).fill(["empty-file", "blocker"]));
    expect(result.files.map((f) => f.status)).toEqual(["fail", "fail"]);
    expect(deps.calls).toHaveLength(0);
  });

  it("records a status per file", async () => {
    const result = await runQaCheck({ files: [put("a.png"), "gone.png"] }, { workspaceRoot: root, ...fake({}, {}, [video]) });
    expect(result.files.map((f) => f.status)).toEqual(["pass", "fail"]);
  });

  it("stores no proof for files over the hashing cap", async () => {
    const deps = { workspaceRoot: root, maxHashBytes: 3, ...fake() };
    const result = await runQaCheck({ files: [put("a.mp4")] }, deps);
    expect(result.status).toBe("incomplete");
    expect(result.files[0]!.sha256).toBeUndefined();
    expect(result.findings.map((f) => f.code)).toEqual(["too-large"]);
    expect(deps.calls).toHaveLength(0);
    await expect(hashFile(join(root, "a.mp4"), undefined, 3)).rejects.toMatchObject({ name: "QaOversizeError" });
    await expect(hashFile(join(root, "a.mp4"), undefined, 4)).resolves.toMatchObject({ sizeBytes: 4 });
  });

  it("reports proofs only for stable bytes", async () => {
    const onProof = vi.fn();
    await runQaCheck({ files: [put("a.png"), "gone.png"] }, { workspaceRoot: root, onProof, ...fake({}, {}, [video]) });
    expect(onProof.mock.calls.map((call) => [call[0], call[2]])).toEqual([
      [join(root, "a.png"), (await hashFile(join(root, "a.png"))).sha256],
    ]);
  });
});

describe("total time budget", () => {
  it("keeps completed results and marks the rest incomplete", async () => {
    const limits: number[] = [];
    const base = fake({}, {}, [video]);
    const exec = async (file: string, args: string[], opts: { timeoutMs: number }) => {
      limits.push(opts.timeoutMs);
      if (file.endsWith("ffmpeg") && args.some((arg) => arg.endsWith("b.png"))) await new Promise((done) => setTimeout(done, 450));
      return base.exec(file, args);
    };
    const files = [put("a.png"), put("b.png"), put("c.png")];
    const result = await runQaCheck({ files }, { workspaceRoot: root, exec, find: base.find, totalTimeoutMs: 400 });
    expect(limits).toHaveLength(4);
    expect(Math.max(...limits)).toBeLessThanOrEqual(400);
    expect(result.status).toBe("incomplete");
    expect(result.files.map((f) => f.status)).toEqual(["pass", "pass", "incomplete"]);
    expect(result.files[2]!.sha256).toBeUndefined();
    expect(result.findings).toEqual([expect.objectContaining({ code: "time-budget", asset: "c.png" })]);
  });

  it("does not start ffmpeg once the budget is spent", async () => {
    const base = fake();
    const exec = async (file: string, args: string[]) => {
      await new Promise((done) => setTimeout(done, 250));
      return base.exec(file, args);
    };
    const result = await runQaCheck(
      { files: [put("a.mp4")] }, { workspaceRoot: root, exec, find: base.find, totalTimeoutMs: 200 },
    );
    expect(base.calls).toHaveLength(1);
    expect(result.files[0]!.status).toBe("incomplete");
    expect(result.findings.map((f) => f.code)).toEqual(["time-budget"]);
  });
});

describe("fair budgets and no redundant work", () => {
  it("gives each file a share of the remaining budget", async () => {
    const limits: number[] = [];
    const base = fake();
    const exec = async (file: string, args: string[], opts: { timeoutMs: number }) => {
      if (file.endsWith("ffmpeg")) limits.push(opts.timeoutMs);
      return base.exec(file, args);
    };
    await runQaCheck(
      { files: [put("a.mp4"), put("b.mp4"), put("c.mp4")] },
      { workspaceRoot: root, exec, find: base.find, totalTimeoutMs: 60_000 },
    );
    expect(limits[0]).toBeLessThanOrEqual(20_000);
    expect(limits[1]).toBeGreaterThan(20_000);
    expect(limits[1]).toBeLessThanOrEqual(30_000);
    expect(limits[2]).toBeGreaterThan(30_000);
  });

  /** A decode of a `slow*` file needs `needMs`; a shorter limit times it out. */
  const slowExec = (needMs: number) => {
    const base = fake();
    let clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const exec = async (file: string, args: string[], opts: { timeoutMs: number }) => {
      const slow = file.endsWith("ffmpeg") && args.some((arg) => arg.includes("slow"));
      if (!slow) return base.exec(file, args);
      clock += Math.min(needMs, opts.timeoutMs);
      return opts.timeoutMs < needMs ? { ...(await base.exec(file, args)), ok: false, timedOut: true } : base.exec(file, args);
    };
    return { exec, find: base.find, workspaceRoot: root, totalTimeoutMs: 60_000 };
  };

  it("lets a slow video listed first use what the stills leave, in input order", async () => {
    const deps = slowExec(50_000);
    const result = await runQaCheck({ files: [put("slow.mp4"), put("a.png"), put("b.png")] }, deps);
    vi.restoreAllMocks();
    expect(result.files.map((file) => file.path)).toEqual(["slow.mp4", "a.png", "b.png"]);
    expect(result.findings.filter((entry) => entry.code === "time-budget")).toEqual([]);
  });

  it("retries a video that outlasted its share, and says why one could not be retried", async () => {
    const retried = await runQaCheck({ files: [put("slow.mp4"), put("q1.mp4"), put("q2.mp4")] }, slowExec(35_000));
    expect(retried.findings.filter((entry) => entry.code === "time-budget")).toEqual([]);
    const starved = await runQaCheck({ files: [put("slow1.mp4"), put("slow2.mp4")] }, slowExec(90_000));
    vi.restoreAllMocks();
    expect(starved.files.map((file) => file.path)).toEqual(["slow1.mp4", "slow2.mp4"]);
    const messages = starved.findings.filter((entry) => entry.code === "time-budget").map((entry) => entry.message);
    expect(messages).toEqual([expect.stringContaining("total time budget ran out"), expect.stringContaining("total time")]);
  });

  it("resolves each tool once per run", async () => {
    const find = vi.fn(async (name: string) => `/bin/${name}`);
    await runQaCheck({ files: [put("a.mp4"), put("b.mp4")] }, { workspaceRoot: root, exec: fake().exec, find });
    expect(find.mock.calls.map((call) => call[0]).sort()).toEqual(["ffmpeg", "ffprobe"]);
  });

  it("hashes once when nothing is analyzed and twice around a decode", async () => {
    vi.mocked(hashFile).mockClear();
    const onProof = vi.fn();
    const deps = { workspaceRoot: root, onProof, ...fake() };
    await runQaCheck({ files: [put("a.md"), put("b.mp4", ""), put("c.m3u8")] }, deps);
    expect(hashFile).toHaveBeenCalledTimes(3);
    expect(onProof).toHaveBeenCalledTimes(3);
    vi.mocked(hashFile).mockClear();
    await runQaCheck({ files: [put("d.mp4")] }, deps);
    expect(hashFile).toHaveBeenCalledTimes(2);
  });
});

describe("abort and bounded execution", () => {
  it("propagates abort from hashing and from a running tool", async () => {
    put("a.mp4");
    const done = new AbortController();
    done.abort();
    await expect(hashFile(join(root, "a.mp4"), done.signal)).rejects.toMatchObject({ name: "AbortError" });
    const controller = new AbortController();
    const exec = async () => {
      controller.abort();
      return ok({ ok: false, aborted: true });
    };
    await expect(runQaCheck({ files: ["a.mp4"] }, { workspaceRoot: root, signal: controller.signal, exec, find: fake().find }))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  const run = (script: string, over: { maxBytes?: number; timeoutMs?: number } = {}) =>
    runBounded(process.execPath, ["-e", script], { timeoutMs: 10_000, maxBytes: 100_000, ...over });

  it("keeps output past the capture tail and flags truncation and missing binaries", async () => {
    const full = await run("process.stdout.write('a'.repeat(20000))");
    expect(full).toMatchObject({ ok: true, code: 0, truncated: false });
    expect(full.stdout).toHaveLength(20000);
    const cut = await run("process.stdout.write('a'.repeat(20000))", { maxBytes: 1000 });
    expect(cut.truncated).toBe(true);
    expect(cut.stdout.length).toBeLessThanOrEqual(1000);
    expect((await run("setInterval(() => {}, 1000)", { timeoutMs: 100 })).timedOut).toBe(true);
    const missing = await runBounded(join(root, "nope"), [], { timeoutMs: 1000, maxBytes: 10 });
    expect(missing).toMatchObject({ ok: false, missingBinary: true });
  });
});

const installed = ["ffmpeg", "ffprobe"].every((name) => {
  try { return Boolean(execFileSync(name, ["-version"])); } catch { return false; }
});

describe.skipIf(!installed)("real ffmpeg/ffprobe smoke", () => {
  const make = (name: string, args: string[]): boolean => {
    try {
      execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args, join(root, name)], { stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  };
  const picture = ["-f", "lavfi", "-i", "testsrc=s=320x240:r=10:d=1"];
  const tone = ["-f", "lavfi", "-i", "sine=d=1"];
  const still = [...picture, "-frames:v", "1"];
  const apng = [...picture, "-f", "apng"];

  it("accepts real media with the exact production flags", async () => {
    const made = ([
      ["a.mp4", [...picture, ...tone, "-shortest"]], ["a.mov", [...picture, ...tone, "-shortest"]],
      ["a.mkv", [...picture, ...tone, "-shortest"]], ["a.webm", [...picture, ...tone, "-shortest"]],
      ["a.mp3", tone], ["a.wav", tone], ["a.png", still], ["a.jpg", still], ["a.webp", still],
      ["b.apng", apng], ["b.png", apng],
    ] as const).filter(([name, args]) => make(name, [...args])).map(([name]) => name);
    console.log(`qa smoke media: ${made.join(" ")}`);
    expect(made).toEqual(expect.arrayContaining(["a.mp4", "a.wav", "a.png", "a.jpg", "b.apng", "b.png"]));
    const result = await runQaCheck({ files: made }, { workspaceRoot: root });
    expect(result.findings).toEqual([]);
    expect(result.status).toBe("pass");
    expect(result.files.find((f) => f.path === "a.png")).toMatchObject({ width: 320, height: 240 });
  }, 60_000);

  it("parses real black, freeze and silence detections", async () => {
    expect(make("dead.mp4", [
      "-f", "lavfi", "-i", "color=black:s=320x240:r=10:d=4", "-f", "lavfi", "-i", "anullsrc", "-shortest",
    ])).toBe(true);
    const result = await runQaCheck({ files: ["dead.mp4"] }, { workspaceRoot: root });
    expect(result.findings.map((f) => f.code)).toEqual(["black", "freeze", "silence"]);
    expect(result.status).toBe("pass");
  }, 60_000);

  it("fails a file with a corrupted packet that still probes cleanly", async () => {
    expect(make("bad.mkv", ["-f", "lavfi", "-i", "testsrc=s=320x240:r=10:d=2", "-c:v", "png"])).toBe(true);
    const clean = await runQaCheck({ files: ["bad.mkv"] }, { workspaceRoot: root });
    expect(clean.status).toBe("pass");
    const bytes = readFileSync(join(root, "bad.mkv"));
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let at = -1;
    for (let frame = 0; frame < 15; frame += 1) at = bytes.indexOf(signature, at + 1);
    expect(at).toBeGreaterThan(0);
    bytes.fill(0, at + signature.length, at + signature.length + 40);
    writeFileSync(join(root, "bad.mkv"), bytes);
    const result = await runQaCheck({ files: ["bad.mkv"] }, { workspaceRoot: root });
    expect(result.findings.map((f) => f.code)).toEqual(["decode-failed"]);
    expect(result.status).toBe("fail");
  }, 60_000);

  it("fails an image with a corrupted IDAT that still probes cleanly", async () => {
    expect(make("bad.png", still)).toBe(true);
    const bytes = readFileSync(join(root, "bad.png"));
    const at = bytes.indexOf("IDAT", 0, "latin1");
    expect(at).toBeGreaterThan(0);
    const length = bytes.readUInt32BE(at - 4);
    bytes.fill(0xff, at + 4, at + 4 + length);
    writeFileSync(join(root, "bad.png"), bytes);
    const result = await runQaCheck({ files: ["bad.png"] }, { workspaceRoot: root });
    expect(result.files[0]).toMatchObject({ width: 320, height: 240 });
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual([["decode-failed", "blocker"]]);
    expect(result.status).toBe("fail");
  }, 60_000);

  it.each(["indexOf", "lastIndexOf"] as const)("fails an APNG with a corrupt later frame (%s fdAT)", async (find) => {
    expect(make("bad.apng", ["-f", "lavfi", "-i", "testsrc=s=320x240:r=10:d=5", "-f", "apng"])).toBe(true);
    const bytes = readFileSync(join(root, "bad.apng"));
    const at = bytes[find]("fdAT");
    expect(at).toBeGreaterThan(0);
    bytes.fill(0xff, at + 8, at + 4 + bytes.readUInt32BE(at - 4)); // keeps the fdAT sequence number
    writeFileSync(join(root, "bad.apng"), bytes);
    // FFmpeg reads ahead past the first frame, so only a late corruption proves a one-frame decode misses it.
    if (find === "lastIndexOf") execFileSync("ffmpeg", imageDecodeArgs(join(root, "bad.apng")), { stdio: "pipe" });
    const result = await runQaCheck({ files: ["bad.apng"] }, { workspaceRoot: root });
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual([["decode-failed", "blocker"]]);
  }, 60_000);

  it("fails a truncated JPEG that still probes cleanly", async () => {
    expect(make("cut.jpg", still)).toBe(true);
    const bytes = readFileSync(join(root, "cut.jpg"));
    writeFileSync(join(root, "cut.jpg"), bytes.subarray(0, Math.floor(bytes.length / 2)));
    const result = await runQaCheck({ files: ["cut.jpg"] }, { workspaceRoot: root });
    expect(result.files[0]).toMatchObject({ width: 320, height: 240 });
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual([["decode-failed", "blocker"]]);
    expect(result.status).toBe("fail");
  }, 60_000);

  it("does not block a valid animated WebP", async (context) => {
    if (!make("anim.webp", [...picture, "-c:v", "libwebp_anim"])) context.skip();
    const result = await runQaCheck({ files: ["anim.webp"] }, { workspaceRoot: root });
    console.log(`animated webp: ${result.status} ${result.findings.map((f) => f.code).join(" ")}`);
    expect(result.findings.filter((f) => f.severity === "blocker")).toEqual([]);
  }, 60_000);

  it("rejects concat and hls playlists disguised as media", async () => {
    expect(make("part.wav", tone)).toBe(true);
    put("concat.mp4", "ffconcat version 1.0\nfile 'part.wav'\n");
    put("hls.mp4", "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\npart.wav\n#EXT-X-ENDLIST\n");
    expect(existsSync(join(root, "part.wav"))).toBe(true); mkdirSync(join(root, "unused"));
    const result = await runQaCheck({ files: ["concat.mp4", "hls.mp4"] }, { workspaceRoot: root });
    expect(result.status).toBe("fail");
    expect(result.findings.map((f) => f.code)).toEqual(["unreadable", "unreadable"]);
  }, 60_000);
});
