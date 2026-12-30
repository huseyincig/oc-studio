/** A service daemon with a minimal PATH must still find user-local and managed FFmpeg installs. */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { QaExecResult } from "../src/qa/qa-exec.js";
import { runQaCheck } from "../src/qa/qa-runner.js";

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "qa-lookup-")));
  writeFileSync(join(root, "a.mp4"), "data");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const probe = JSON.stringify({ streams: [{ codec_type: "video", width: 1, height: 1 }], format: { duration: "1" } });

function recorder() {
  const files: string[] = [];
  const exec = async (file: string): Promise<QaExecResult> => {
    files.push(file);
    return {
      ok: true, code: 0, stdout: /ffprobe(\.exe)?$/i.test(file) ? probe : "", stderr: "",
      truncated: false, timedOut: false, aborted: false, missingBinary: false,
    };
  };
  return { files, exec };
}

describe("tool lookup with a minimal PATH", () => {
  it.each([
    ["darwin", "/home/u/.local/bin/ffprobe", "/opt/homebrew/bin/ffmpeg"],
    ["linux", "/usr/local/bin/ffprobe", "/home/u/.local/share/oc-studio/npm/bin/ffmpeg"],
  ] as const)("on %s searches the standard and managed folders", async (platform, ffprobe, ffmpeg) => {
    const { files, exec } = recorder();
    const installed = new Set<string>([ffprobe, ffmpeg]);
    const result = await runQaCheck({ files: ["a.mp4"] }, {
      workspaceRoot: root, exec,
      host: { platform, env: { PATH: "/usr/bin:/bin" }, homeDir: "/home/u", existsSync: (path) => installed.has(path) },
    });
    expect(result.status).toBe("pass");
    expect(files).toEqual([ffprobe, ffmpeg]);
  });

  it("on win32 searches the WinGet links and managed npm folders", async () => {
    const { files, exec } = recorder();
    const local = "C:\\Users\\u\\AppData\\Local";
    const ffprobe = `${local}\\Microsoft\\WinGet\\Links\\ffprobe.exe`;
    const ffmpeg = `${local}\\oc-studio\\npm\\ffmpeg.exe`;
    const installed = new Set([ffprobe, ffmpeg].map((path) => path.toLowerCase()));
    const result = await runQaCheck({ files: ["a.mp4"] }, {
      workspaceRoot: root, exec,
      host: {
        platform: "win32", env: { PATH: "C:\\Windows", LOCALAPPDATA: local }, homeDir: "C:\\Users\\u",
        existsSync: (path) => installed.has(path.toLowerCase()),
      },
    });
    expect(result.status).toBe("pass");
    expect(files.map((file) => file.toLowerCase())).toEqual([...installed]);
  });
});
