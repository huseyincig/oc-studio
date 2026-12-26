import { ChildProcess, execFileSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync,
  utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toAssetRows } from "../src/asset-rows.js";
import { PosterTimeoutError, attachVideoPosters, extractPoster } from "../src/video-posters.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PREFIX = "data:image/jpeg;base64,";

let root: string;
let outside: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "poster-"));
  outside = mkdtempSync(join(tmpdir(), "poster-out-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const row = (path: string, extra: Record<string, unknown> = {}) => ({ path, kind: "video", ...extra });
const put = (path: string, content = "data") => {
  writeFileSync(join(root, path), content);
  return row(path);
};
const fakeExtract = () => vi.fn(async (): Promise<Buffer | undefined> => JPEG);
const posters = (rows: Record<string, unknown>[]) => rows.filter((entry) => "videoPosterDataUrl" in entry);

describe("attachVideoPosters", () => {
  it("attaches a data URL and serves repeat listings from the cache", async () => {
    const rows = [put("a.mp4")];
    const extract = fakeExtract();
    const [first] = await attachVideoPosters(root, rows, undefined, { extract });
    const [second] = await attachVideoPosters(root, rows, undefined, { extract });
    expect(first!.videoPosterDataUrl).toBe(PREFIX + JPEG.toString("base64"));
    expect(second!.videoPosterDataUrl).toBe(first!.videoPosterDataUrl);
    expect(extract).toHaveBeenCalledTimes(1);
    expect(rows[0]).not.toHaveProperty("videoPosterDataUrl");
    utimesSync(join(root, "a.mp4"), new Date(0), new Date(0));
    await attachVideoPosters(root, rows, undefined, { extract });
    expect(extract).toHaveBeenCalledTimes(2);
  });

  it("extracts at most six fresh videos per scan, one at a time", async () => {
    const rows = Array.from({ length: 9 }, (_, index) => put(`v${index}.mp4`));
    let active = 0;
    let peak = 0;
    const extract = vi.fn(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((done) => setTimeout(done, 5));
      active -= 1;
      return JPEG;
    });
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract }))).toHaveLength(6);
    expect(extract).toHaveBeenCalledTimes(6);
    expect(peak).toBe(1);
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract }))).toHaveLength(9);
    expect(extract).toHaveBeenCalledTimes(9);
  });

  it("remembers failures so broken videos cannot starve the others", async () => {
    const rows = Array.from({ length: 8 }, (_, index) => put(`v${index}.mp4`));
    const extract = vi.fn(async (absPath: string) => (/v[0-5]\.mp4$/.test(absPath) ? undefined : JPEG));
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract }))).toHaveLength(0);
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract }))).toHaveLength(2);
    expect(extract).toHaveBeenCalledTimes(8);
  });

  it("skips non-videos and videos that already have a companion preview", async () => {
    const extract = fakeExtract();
    const rows = [{ ...put("a.png"), kind: "image" }, { ...put("b.mp4"), companionPreview: "a.png" }];
    expect(await attachVideoPosters(root, rows, undefined, { extract })).toEqual(rows);
    expect(extract).not.toHaveBeenCalled();
  });

  it("refuses symlinks, escapes, directories and missing files", async () => {
    writeFileSync(join(outside, "secret.mp4"), "x");
    symlinkSync(join(outside, "secret.mp4"), join(root, "out.mp4"));
    put("real.mp4");
    symlinkSync(join(root, "real.mp4"), join(root, "inner.mp4"));
    symlinkSync(outside, join(root, "linked"));
    mkdirSync(join(root, "dir.mp4"));
    const extract = fakeExtract();
    const rows = ["out.mp4", "inner.mp4", "linked/secret.mp4", "../x.mp4", "dir.mp4", "gone.mp4"].map((path) => row(path));
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract }))).toHaveLength(0);
    expect(extract).not.toHaveBeenCalled();
  });

  it("drops output that is not a JPEG or exceeds 48 KB", async () => {
    const big = Buffer.concat([JPEG, Buffer.alloc(48 * 1024)]);
    for (const [name, output] of [["a.mp4", Buffer.from("nope")], ["b.mp4", big]] as const) {
      const result = await attachVideoPosters(root, [put(name)], undefined, { extract: async () => output });
      expect(posters(result)).toHaveLength(0);
    }
  });

  it("is a silent no-op without FFmpeg", async () => {
    const rows = [put("a.mp4")];
    expect(await attachVideoPosters(root, rows, undefined, { ffmpegPath: join(root, "no-ffmpeg") })).toEqual(rows);
  });

  it("rejects when the listing is aborted and does not cache that attempt", async () => {
    const rows = [put("a.mp4")];
    const controller = new AbortController();
    const aborting = async () => {
      controller.abort();
      return undefined;
    };
    await expect(attachVideoPosters(root, rows, controller.signal, { extract: aborting }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract: fakeExtract() }))).toHaveLength(1);
  });
});

describe.skipIf(process.platform === "win32")("process limits", () => {
  const stub = (body: string): string => {
    const path = join(outside, "ffmpeg");
    writeFileSync(path, `#!/bin/sh\n[ "$1" = "-version" ] && exit 0\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  };

  it("kills a hung child at the timeout", async () => {
    const started = Date.now();
    const result = await attachVideoPosters(root, [put("a.mp4")], undefined, {
      ffmpegPath: stub("exec sleep 30"), timeoutMs: 200,
    });
    expect(posters(result)).toHaveLength(0);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("kills the child on abort", async () => {
    const ffmpegPath = stub("exec sleep 30");
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const started = Date.now();
    await expect(attachVideoPosters(root, [put("a.mp4")], controller.signal, { ffmpegPath }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("kills a child that floods stdout", async () => {
    const output = await extractPoster(join(root, "a.mp4"), { ffmpegPath: stub("exec yes"), timeoutMs: 2_000 });
    expect(output).toBeUndefined();
  });
});

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((done) => (open = done));
  return { open, opened };
};

describe("bounded and contained extraction", () => {
  it("re-checks containment when a queued extraction starts", async () => {
    put("a.mp4");
    put("b.mp4");
    writeFileSync(join(outside, "secret.mp4"), "x");
    const entered = gate();
    const barrier = gate();
    const extract = vi.fn(async () => {
      entered.open();
      await barrier.opened;
      return JPEG;
    });
    const first = attachVideoPosters(root, [row("a.mp4")], undefined, { extract });
    const second = attachVideoPosters(root, [row("b.mp4")], undefined, { extract });
    await entered.opened;
    rmSync(join(root, "b.mp4"));
    symlinkSync(join(outside, "secret.mp4"), join(root, "b.mp4"));
    barrier.open();
    await first;
    expect(posters(await second)).toHaveLength(0);
    expect(extract).toHaveBeenCalledTimes(1);
  });

  it("hands the canonical path to the extractor", async () => {
    put("a.mp4");
    const link = join(outside, "workspace");
    symlinkSync(root, link);
    const extract = fakeExtract();
    await attachVideoPosters(link, [row("a.mp4")], undefined, { extract });
    expect(extract).toHaveBeenCalledWith(join(realpathSync(root), "a.mp4"), expect.anything());
  });

  it("drops work beyond the pending bound without caching it", async () => {
    const entered = gate();
    const barrier = gate();
    const extract = vi.fn(async () => {
      entered.open();
      await barrier.opened;
      return JPEG;
    });
    const listings = Array.from({ length: 12 }, (_, index) =>
      attachVideoPosters(root, [put(`p${index}.mp4`)], undefined, { extract }));
    await entered.opened;
    barrier.open();
    expect(posters((await Promise.all(listings)).flat())).toHaveLength(8);
    expect(extract).toHaveBeenCalledTimes(8);
    const retried = await attachVideoPosters(root, [row("p11.mp4")], undefined, { extract });
    expect(posters(retried)).toHaveLength(1);
  });

  it("returns at the listing budget and serves the finished poster later", async () => {
    const rows = [put("a.mp4"), put("b.mp4"), put("c.mp4")];
    const extract = vi.fn(async () => {
      await pause(200);
      return JPEG;
    });
    const started = Date.now();
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract, budgetMs: 60 }))).toHaveLength(0);
    expect(Date.now() - started).toBeLessThan(180);
    await pause(250);
    expect(extract).toHaveBeenCalledTimes(1);
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract, budgetMs: 0 }))).toHaveLength(1);
  });

  it("limits a cold listing to about two seconds by default", async () => {
    const extract = vi.fn(async () => {
      await pause(3_000);
      return JPEG;
    });
    const started = Date.now();
    await attachVideoPosters(root, [put("a.mp4")], undefined, { extract });
    expect(Date.now() - started).toBeLessThan(2_600);
    await pause(3_100 - (Date.now() - started));
  }, 10_000);

  it("retries timeouts, after the videos that were never tried", async () => {
    const rows = Array.from({ length: 8 }, (_, index) => put(`v${index}.mp4`));
    const extract = vi.fn(async (absPath: string) => {
      if (/v[0-5]\.mp4$/.test(absPath)) throw new PosterTimeoutError();
      return JPEG;
    });
    await attachVideoPosters(root, rows, undefined, { extract });
    expect(posters(await attachVideoPosters(root, rows, undefined, { extract }))).toHaveLength(2);
    expect(extract.mock.calls.filter(([path]) => path.endsWith("v0.mp4")).length).toBeGreaterThan(1);
  });
});

describe.skipIf(process.platform === "win32")("trusted FFmpeg process", () => {
  const script = (dir: string, body: string, version = "exit 0"): string => {
    const path = join(dir, "ffmpeg");
    writeFileSync(path, `#!/bin/sh\n[ "$1" = "-version" ] && ${version}\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  };
  const JPEG_OUT = "printf '\\377\\330\\377\\340'";
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("never runs an ffmpeg found inside the workspace through PATH", async () => {
    const marker = join(outside, "ran");
    script(root, `: > '${marker}'`, `{ : > '${marker}'; exit 0; }`);
    vi.stubEnv("PATH", root);
    await attachVideoPosters(root, [put("a.mp4")]);
    expect(existsSync(marker)).toBe(false);
  });

  it("rejects an explicit ffmpegPath that resolves into the workspace", async () => {
    const marker = join(outside, "ran");
    const inside = script(root, `: > '${marker}'; ${JPEG_OUT}`);
    const link = join(outside, "linked-ffmpeg");
    symlinkSync(inside, link);
    for (const ffmpegPath of [inside, link, "ffmpeg"]) {
      expect(posters(await attachVideoPosters(root, [put("a.mp4")], undefined, { ffmpegPath }))).toHaveLength(0);
    }
    expect(existsSync(marker)).toBe(false);
  });

  it("hides secret environment variables from the child", async () => {
    vi.stubEnv("POSTER_API_KEY", "top-secret");
    const dump = join(outside, "env.txt");
    const ffmpegPath = script(outside, `env > '${dump}'; ${JPEG_OUT}`);
    await attachVideoPosters(root, [put("a.mp4")], undefined, { ffmpegPath });
    // Booleans only: a failing string assertion would print the whole environment.
    const seen = readFileSync(dump, "utf8");
    expect({ path: seen.includes("PATH="), secret: seen.includes("top-secret") }).toEqual({ path: true, secret: false });
  });

  it("kills the whole process tree at the timeout", async () => {
    const pidFile = join(outside, "pid");
    const ffmpegPath = script(outside, `sleep 30 &\necho $! > '${pidFile}'\nwait`);
    await attachVideoPosters(root, [put("a.mp4")], undefined, { ffmpegPath, timeoutMs: 300 });
    const pid = Number(readFileSync(pidFile, "utf8"));
    const alive = () => {
      try {
        // A killed, not yet reaped process is a zombie, which still accepts signal 0.
        return !/\)\s+Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
      } catch {
        return false;
      }
    };
    await pause(100);
    const survived = alive();
    if (survived) process.kill(pid, "SIGKILL");
    expect(survived).toBe(false);
  });

  it("settles even when the kill has no effect", async () => {
    const ffmpegPath = script(outside, "exec sleep 3");
    vi.spyOn(process, "kill").mockReturnValue(true);
    vi.spyOn(ChildProcess.prototype, "kill").mockReturnValue(true);
    const started = Date.now();
    await attachVideoPosters(root, [put("a.mp4")], undefined, { ffmpegPath, timeoutMs: 200 });
    expect(Date.now() - started).toBeLessThan(1_800);
  }, 10_000);

  it("does not remember a timeout as a broken video", async () => {
    const marker = join(outside, "slow-once");
    const ffmpegPath = script(outside, `if [ -e '${marker}' ]; then ${JPEG_OUT}; else : > '${marker}'; exec sleep 30; fi`);
    const rows = [put("a.mp4")];
    const options = { ffmpegPath, timeoutMs: 300 };
    expect(posters(await attachVideoPosters(root, rows, undefined, options))).toHaveLength(0);
    expect(posters(await attachVideoPosters(root, rows, undefined, options))).toHaveLength(1);
  });
});

const installed = (() => {
  try { return Boolean(execFileSync("ffmpeg", ["-version"])); } catch { return false; }
})();

describe.skipIf(!installed)("real ffmpeg smoke", () => {
  const make = (name: string, seconds: string) =>
    execFileSync("ffmpeg", [
      "-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", `testsrc=s=160x120:r=10:d=${seconds}`,
      "-pix_fmt", "yuv420p", join(root, name),
    ], { stdio: "pipe" });
  const soiOf = (url: unknown) =>
    Buffer.from(String(url).slice(PREFIX.length), "base64").subarray(0, 3).toString("hex");

  it("extracts a JPEG once and reuses it", async () => {
    make("a.mp4", "1");
    const extract = vi.fn(extractPoster);
    const before = readFileSync(join(root, "a.mp4"));
    const [first] = await attachVideoPosters(root, [row("a.mp4")], undefined, { extract });
    await attachVideoPosters(root, [row("a.mp4")], undefined, { extract });
    expect(String(first!.videoPosterDataUrl).startsWith(PREFIX)).toBe(true);
    expect(soiOf(first!.videoPosterDataUrl)).toBe("ffd8ff");
    expect(extract).toHaveBeenCalledTimes(1);
    expect(readFileSync(join(root, "a.mp4"))).toEqual(before);
  });

  it("falls back to the first frame for clips shorter than the seek point", async () => {
    make("short.mp4", "0.2");
    const [result] = await attachVideoPosters(root, [row("short.mp4")]);
    expect(soiOf(result!.videoPosterDataUrl)).toBe("ffd8ff");
  });

  it("does not follow a playlist disguised as a video", async () => {
    make("part.mp4", "1");
    const disguised = put("list.mp4", "ffconcat version 1.0\nfile 'part.mp4'\n");
    expect(posters(await attachVideoPosters(root, [disguised]))).toHaveLength(0);
  });

  it("is wired into toAssetRows", async () => {
    make("a.mp4", "1");
    const absolutePath = join(root, "a.mp4");
    const [result] = await toAssetRows(
      [{ path: "a.mp4", absolutePath, kind: "video", sizeBytes: statSync(absolutePath).size }], root,
    );
    expect(soiOf(result!.videoPosterDataUrl)).toBe("ffd8ff");
  });
});
