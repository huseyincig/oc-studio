/** In-memory video poster frames via the FFmpeg CLI; nothing is written to disk. */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { findOnPath, resolveWindowsSystemBinary, scrubSecretEnv } from "./doctor/doctor-proc.js";
import { isCanonicalPathInside, isLexicallyInside, resolveWorkspacePath } from "./path-containment.js";
import { groupSpawnOptions, killProcessGroup, trackProcessGroup } from "./process-tree.js";

const TIMEOUT_MS = 2_500;
const DETECT_TIMEOUT_MS = 5_000;
const LISTING_BUDGET_MS = 2_000;
const SETTLE_AFTER_KILL_MS = 750;
const MAX_POSTER_BYTES = 48 * 1024;
const MAX_CACHE_ENTRIES = 64;
const MAX_FRESH_PER_SCAN = 6;
const MAX_PENDING = 8;
/** Demuxers that read only the named file, so a disguised playlist cannot pull in others. */
const FORMATS = "mov,matroska,avi,mpeg,mpegts,flv,asf,ogg,gif";

export interface PosterRun {
  ffmpegPath: string;
  signal?: AbortSignal;
  timeoutMs: number;
}

export interface PosterOptions {
  extract?: (absPath: string, run: PosterRun) => Promise<Buffer | undefined>;
  /** Absolute and outside the workspace, like a binary found on PATH. */
  ffmpegPath?: string;
  timeoutMs?: number;
  /** How long one listing waits for posters; the rest appear on a later refresh. */
  budgetMs?: number;
}

/** The video may be fine, so a later listing tries it again. */
export class PosterTimeoutError extends Error {
  constructor() {
    super("Poster extraction timed out");
    this.name = "PosterTimeoutError";
  }
}

/** `null` remembers a decode failure, so a broken video is not retried on every listing. */
const cache = new Map<string, string | null>();
/** Videos that timed out queue behind untried ones, so they cannot use up every budget. */
const slow = new Set<string>();
const detected = new Map<string, Promise<boolean>>();
const pathLookup = new Map<string, Promise<string | undefined>>();
let queue: Promise<unknown> = Promise.resolve();
let pending = 0;

/** Kills the child and its helpers. */
function killTree(child: ChildProcess): void {
  const single = (): void => void child.kill("SIGKILL");
  if (process.platform !== "win32") {
    if (!killProcessGroup(child, "SIGKILL")) single();
    return;
  }
  const taskkill = resolveWindowsSystemBinary(["System32", "taskkill.exe"]);
  if (!taskkill || !child.pid) return single();
  const killer = spawn(taskkill, ["/PID", String(child.pid), "/T", "/F"], {
    shell: false, stdio: "ignore", windowsHide: true, env: scrubSecretEnv(),
  });
  killer.once("error", single);
  killer.once("close", (code) => {
    if (code !== 0 && child.exitCode === null) single();
  });
}

interface Captured { ok: boolean; output: Buffer; killed: boolean; timedOut: boolean; started: boolean }

/** Runs without a shell; resolves stdout only if it stays within `maxBytes`. */
function capture(
  file: string,
  args: string[],
  { timeoutMs, signal, maxBytes }: { timeoutMs: number; signal?: AbortSignal; maxBytes: number },
): Promise<Captured> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let killed = false;
    let timedOut = false;
    let started = true;
    let fallback: NodeJS.Timeout | undefined;
    const child = spawn(file, args, {
      ...groupSpawnOptions(), shell: false, stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
      env: scrubSecretEnv(),
    });
    trackProcessGroup(child, { sweepOnExit: true });
    const finish = (ok: boolean): void => {
      clearTimeout(timer);
      clearTimeout(fallback);
      signal?.removeEventListener("abort", kill);
      const output = killed ? Buffer.alloc(0) : Buffer.concat(chunks);
      done({ ok: ok && !killed, output, killed, timedOut, started });
    };
    const kill = (): void => {
      if (killed) return;
      killed = true;
      killTree(child);
      child.stdout.destroy();
      // A child that cannot die must not stall the queue.
      fallback = setTimeout(() => {
        child.unref();
        finish(false);
      }, SETTLE_AFTER_KILL_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    signal?.addEventListener("abort", kill, { once: true });
    if (signal?.aborted) kill();
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) kill();
      else chunks.push(chunk);
    });
    child.on("error", () => {
      started = child.pid !== undefined;
      finish(false);
    });
    child.on("close", (code) => finish(code === 0));
  });
}

/** Seeks to 0.5 s, falling back to the first frame for very short clips. Both share one deadline. */
export async function extractPoster(absPath: string, run: PosterRun): Promise<Buffer | undefined> {
  const deadline = Date.now() + run.timeoutMs;
  for (const seek of ["0.5", "0"]) {
    if (run.signal?.aborted) break;
    const timeoutMs = deadline - Date.now();
    if (timeoutMs <= 0) throw new PosterTimeoutError();
    const { output, killed, timedOut, started } = await capture(run.ffmpegPath, [
      "-hide_banner", "-loglevel", "error", "-ss", seek,
      "-protocol_whitelist", "file,pipe", "-format_whitelist", FORMATS, "-i", absPath,
      "-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "7", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1",
    ], { timeoutMs, maxBytes: MAX_POSTER_BYTES, ...(run.signal ? { signal: run.signal } : {}) });
    if (timedOut) throw new PosterTimeoutError();
    if (!started) throw new Error("FFmpeg could not be started");
    if (output.length > 0) return output;
    if (killed) break;
  }
  return undefined;
}

/** Caches PATH lookup per PATH value so repeated scans avoid re-spawning where.exe/which. */
function cachedOnPath(signal?: AbortSignal): Promise<string | undefined> {
  const pathKey = process.env.PATH ?? process.env.Path ?? "";
  let hit = pathLookup.get(pathKey);
  if (!hit) {
    hit = findOnPath("ffmpeg", signal ? { signal } : {}).then(
      (found) => {
        if (!found) pathLookup.delete(pathKey);
        return found;
      },
      () => {
        pathLookup.delete(pathKey);
        return undefined;
      },
    );
    pathLookup.set(pathKey, hit);
    if (pathLookup.size > 8) pathLookup.delete(pathLookup.keys().next().value!);
  }
  return hit;
}

/** An absolute executable outside the workspace; never a bare name the OS would look up again. */
async function trustedFfmpeg(
  workspaceRoot: string, explicit: string | undefined, signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    const found = explicit ?? (await cachedOnPath(signal));
    if (!found || !isAbsolute(found)) return undefined;
    const inside = isLexicallyInside(workspaceRoot, found) ||
      isCanonicalPathInside(realpathSync(workspaceRoot), realpathSync(found));
    // Spawned as found: multi-call launchers depend on the name they are started by.
    return inside ? undefined : found;
  } catch {
    return undefined;
  }
}

async function available(ffmpegPath: string): Promise<boolean> {
  let probe = detected.get(ffmpegPath);
  if (!probe) {
    probe = capture(ffmpegPath, ["-version"], { timeoutMs: DETECT_TIMEOUT_MS, maxBytes: 64 * 1024 })
      .then(({ ok }) => ok, () => false);
    detected.set(ffmpegPath, probe);
  }
  const ok = await probe;
  if (!ok) detected.delete(ffmpegPath);
  return ok;
}

function remember(key: string, value: string | null): void {
  slow.delete(key);
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
}

function rememberSlow(key: string): void {
  slow.add(key);
  if (slow.size > MAX_CACHE_ENTRIES) slow.delete(slow.keys().next().value!);
}

interface Video { absPath: string; stat: Stats; key: string }

/** A regular, contained, non-symlink file by its canonical path, or undefined. */
function containedVideo(workspaceRoot: string, path: string): Video | undefined {
  try {
    const contained = resolveWorkspacePath(workspaceRoot, path);
    if (contained === undefined || !lstatSync(contained).isFile()) return undefined;
    const absPath = realpathSync(contained);
    if (!isCanonicalPathInside(realpathSync(workspaceRoot), absPath)) return undefined;
    const stat = lstatSync(absPath);
    if (!stat.isFile()) return undefined;
    return { absPath, stat, key: JSON.stringify([resolve(absPath), stat.size, stat.mtimeMs]) };
  } catch {
    return undefined;
  }
}

/** One FFmpeg child per process at a time; work beyond the bound is dropped. */
function serialized<T>(task: () => Promise<T>): Promise<T | undefined> {
  if (pending >= MAX_PENDING) return Promise.resolve(undefined);
  pending += 1;
  const next = queue.then(task).finally(() => {
    pending -= 1;
  });
  queue = next.catch(() => undefined);
  return next;
}

/** Resolves undefined at the deadline; the work itself carries on and may fill the cache. */
function before<T>(deadline: number, work: Promise<T>): Promise<T | undefined> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => done(undefined), Math.max(0, deadline - Date.now()));
    work.then(done, fail).finally(() => clearTimeout(timer));
  });
}

export async function attachVideoPosters(
  workspaceRoot: string,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
  options: PosterOptions = {},
): Promise<Record<string, unknown>[]> {
  const extract = options.extract ?? extractPoster;
  const deadline = Date.now() + (options.budgetMs ?? LISTING_BUDGET_MS);
  let fresh = 0;
  let resolved: Promise<string | undefined> | undefined;

  const cached = (key: string): string | undefined => {
    const hit = cache.get(key);
    if (hit !== undefined) remember(key, hit);
    return hit ?? undefined;
  };

  const create = async (path: string): Promise<string | undefined> => {
    const ffmpegPath = await (resolved ??= trustedFfmpeg(workspaceRoot, options.ffmpegPath, signal));
    if (!options.extract && !(ffmpegPath && (await available(ffmpegPath)))) return undefined;
    const run: PosterRun = {
      ffmpegPath: ffmpegPath ?? "",
      timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    };
    return serialized(async () => {
      signal?.throwIfAborted();
      // The file may have been replaced while this one waited.
      const video = containedVideo(workspaceRoot, path);
      if (!video) return undefined;
      // Another listing may have extracted it meanwhile.
      if (cache.has(video.key)) return cached(video.key);
      if (Date.now() >= deadline || fresh >= MAX_FRESH_PER_SCAN) return undefined;
      fresh += 1;
      let jpeg: Buffer | undefined;
      try {
        jpeg = await extract(video.absPath, run);
      } catch (error) {
        signal?.throwIfAborted();
        // Only a finished decode says something about the file itself.
        if (error instanceof PosterTimeoutError) rememberSlow(video.key);
        return undefined;
      }
      signal?.throwIfAborted();
      const valid = jpeg && jpeg.length <= MAX_POSTER_BYTES && jpeg.subarray(0, 3).toString("hex") === "ffd8ff";
      const url = valid ? `data:image/jpeg;base64,${jpeg!.toString("base64")}` : null;
      remember(video.key, url);
      return url ?? undefined;
    });
  };

  const result = [...rows];
  const untried: Array<{ index: number; path: string }> = [];
  const retries: typeof untried = [];
  const attach = (index: number, url: string | undefined): void => {
    if (url) result[index] = { ...rows[index], videoPosterDataUrl: url };
  };
  for (const [index, row] of rows.entries()) {
    signal?.throwIfAborted();
    if (row.kind !== "video" || row.companionPreview || typeof row.path !== "string") continue;
    const video = containedVideo(workspaceRoot, row.path);
    if (!video) continue;
    if (cache.has(video.key)) attach(index, cached(video.key));
    else (slow.has(video.key) ? retries : untried).push({ index, path: row.path });
  }
  for (const { index, path } of [...untried, ...retries]) {
    signal?.throwIfAborted();
    if (fresh >= MAX_FRESH_PER_SCAN || Date.now() >= deadline) break;
    attach(index, await before(deadline, create(path)));
  }
  signal?.throwIfAborted();
  return result;
}
