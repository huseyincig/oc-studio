import { lstatSync, realpathSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { extraPathDirs } from "../doctor/doctor-probe-helper.js";
import { findOnPath } from "../doctor/doctor-proc.js";
import { createDoctorDeps } from "../doctor/doctor-types.js";
import type { DoctorDeps } from "../doctor/doctor-types.js";
import { resolveWorkspacePath } from "../path-containment.js";
import { runBounded } from "./qa-exec.js";
import type { QaExecOptions, QaExecResult } from "./qa-exec.js";
import { QaOversizeError, hashFile } from "./qa-hash.js";
import { checkContainer, isContainer } from "./qa-container.js";
import { readExportAudit } from "./qa-export-audit.js";
import {
  ALPHA_PIX_FMT, PLAYLIST_PATTERN, alphaArgs, blocker, decodeArgs, detectionFindings, expectationFindings,
  hasTransparency, imageDecodeArgs, isAnimatedImage, mediaKindOf, parseProbe, probeArgs, warning,
} from "./qa-media.js";
import {
  canMeasureFlat, dimensionFindings, flatPngFindings, flatStatsArgs, flatStatsFindings, printFindings,
} from "./qa-still.js";
import type { QaCheckInput, QaExpect, QaFileResult, QaFinding, QaResult } from "./qa-types.js";

const PROBE_LIMITS = { timeoutMs: 30_000, maxBytes: 1024 * 1024 };
const DECODE_LIMITS = { timeoutMs: 600_000, maxBytes: 2 * 1024 * 1024 };
const TOTAL_TIMEOUT_MS = 600_000;
const MIN_FILE_BUDGET_MS = 5_000;
const MAX_HASH_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 64_000_000;
const UNSUPPORTED_DECODE = /skipping unsupported chunk|not implemented|unknown decoder|decoder .* not found|unsupported/i;
const OPAQUE_VIDEO_PIX_FMT =
  /^(?:yuvj?4(?:20|22|44|40|11|10)p(?:(?:9|10|12|14|16)(?:le|be))?|nv(?:12|16|21|24|42)|p[024](?:10|12|16)(?:le|be)|rgb24|bgr24)$/;

interface ProbedStream {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  disposition?: { attached_pic?: number };
  tags?: Record<string, unknown>;
}

/**
 * Whether an opaque pixel format can be trusted. It cannot for VP8/VP9 tagged `alpha_mode`, for HEVC
 * (Apple's alpha layer is untagged) or when a second video track could hold the matte.
 */
function provablyOpaque(probe: string): boolean {
  const { streams } = JSON.parse(probe) as { streams: ProbedStream[] };
  const videos = streams.filter((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic);
  const [video] = videos;
  return videos.length === 1 && video!.codec_name !== "hevc" && OPAQUE_VIDEO_PIX_FMT.test(video!.pix_fmt ?? "")
    && !Object.entries(video!.tags ?? {}).some(([key, value]) => key.toLowerCase() === "alpha_mode" && String(value) === "1");
}

export interface QaRunnerDeps {
  workspaceRoot: string;
  signal?: AbortSignal;
  exec?: (file: string, args: string[], opts: QaExecOptions) => Promise<QaExecResult>;
  find?: (name: string) => Promise<string | undefined>;
  /** Host that the default `find` searches. */
  host?: Partial<Pick<DoctorDeps, "platform" | "env" | "homeDir" | "existsSync">>;
  now?: () => string;
  /** Budget for all probe and decode calls of one run. */
  totalTimeoutMs?: number;
  maxHashBytes?: number;
  /** Called for each file whose bytes stayed the same throughout the check. */
  onProof?: (absPath: string, stat: Stats, sha256: string) => void;
}

export interface Target { absPath: string; path: string; }
interface Checked { file: QaFileResult; findings: QaFinding[]; incomplete: boolean; }

/** Native absolute and workspace-relative POSIX forms of a contained path; throws on escapes. */
export function workspaceTarget(workspaceRoot: string, input: string): Target {
  const contained = resolveWorkspacePath(workspaceRoot, input);
  if (contained === undefined) throw new Error(`Path is outside the workspace: ${input}`);
  const absPath = resolve(contained);
  return { absPath, path: relative(resolve(workspaceRoot), absPath).split(sep).join("/") };
}

export function resolveTarget(workspaceRoot: string, input: string): Target {
  if (input.includes("%")) throw new Error(`File names containing % are not accepted: ${input}`);
  const target = workspaceTarget(workspaceRoot, input);
  if (lstatSync(target.absPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Symlinked files are not accepted; pass the real path: ${input}`);
  }
  return target;
}

const budgetWarning = (path: string): QaFinding =>
  warning(path, "time-budget", "The total time budget ran out; this file was not fully analyzed.");

async function analyze(
  target: Target, file: QaFileResult, expected: QaExpect | undefined, deps: QaRunnerDeps, deadline: number,
): Promise<Checked> {
  const exec = deps.exec ?? runBounded;
  const find = deps.find!;
  const realPath = realpathSync(target.absPath);
  // image2 expands % anywhere in the path, including directory names.
  if (realPath.includes("%")) throw new Error(`Paths containing % are not accepted: ${target.path}`);
  const done = (findings: QaFinding[], incomplete = false): Checked => ({ file, findings, incomplete });
  const unfinished = (code: string, message: string): Checked => done([warning(file.path, code, message)], true);

  /** Returns the exec result, or a finished verdict when the tool could not complete. */
  const run = async (tool: "ffprobe" | "ffmpeg", args: string[], limits: typeof PROBE_LIMITS): Promise<QaExecResult | Checked> => {
    const binary = await find(tool);
    deps.signal?.throwIfAborted();
    const missing = () => unfinished("missing-tool", `${tool} is not available; media was not analyzed.`);
    if (!binary) return missing();
    const remaining = deadline - Date.now();
    const outOfTime = () => done([budgetWarning(file.path)], true);
    if (remaining <= 0) return outOfTime();
    const timeoutMs = Math.min(limits.timeoutMs, remaining);
    const result = await exec(binary, args, { ...limits, timeoutMs, ...(deps.signal ? { signal: deps.signal } : {}) });
    deps.signal?.throwIfAborted();
    if (result.aborted) throw new DOMException("This operation was aborted", "AbortError");
    if (result.missingBinary) return missing();
    if (result.timedOut) {
      return timeoutMs < limits.timeoutMs ? outOfTime() : unfinished("timeout", `${tool} timed out; analysis is incomplete.`);
    }
    if (result.truncated) return unfinished("truncated", `${tool} output exceeded the limit; analysis is incomplete.`);
    return result;
  };

  const probe = await run("ffprobe", probeArgs(realPath), PROBE_LIMITS);
  if ("file" in probe) return probe;
  const info = probe.ok ? parseProbe(probe.stdout) : undefined;
  if (!info) return done([blocker(file.path, "unreadable", "ffprobe could not read this file as media.")]);
  Object.assign(file, info);
  const findings = expectationFindings(file, expected);
  const image = file.kind === "image";
  if (!image && !(info.hasVideo || info.hasAudio)) return done(findings);
  /** Unfinished, but keeps the expectation findings already made. */
  const skipped = (code: string, message: string): Checked =>
    done([...findings, warning(file.path, code, message)], true);
  if (image && (info.width ?? 0) * (info.height ?? 0) > MAX_IMAGE_PIXELS) {
    return skipped("too-large", "Image dimensions exceed the 64 MP safe decode limit; decode was skipped.");
  }

  const decode = image
    ? await run("ffmpeg", imageDecodeArgs(realPath, isAnimatedImage(probe.stdout)), PROBE_LIMITS)
    : await run("ffmpeg", decodeArgs(realPath, Boolean(info.hasVideo), Boolean(info.hasAudio)), DECODE_LIMITS);
  if ("file" in decode) return { ...decode, findings: [...findings, ...decode.findings] };
  if (!decode.ok) {
    // FFmpeg echoes the input path, whose name must not count as a match.
    if (image && UNSUPPORTED_DECODE.test(decode.stderr.replaceAll(realPath, ""))) {
      return skipped("unsupported-decoder", "ffmpeg build does not support decoding this image feature; decode is incomplete.");
    }
    const message = `ffmpeg could not decode this ${image ? "image" : "file"}.`;
    return done([...findings, blocker(file.path, "decode-failed", message)]);
  }
  let unverified = false;
  if (image) {
    const print = printFindings(file.path, target.absPath, expected);
    findings.push(...print.findings);
    unverified = print.incomplete;
    if (!isAnimatedImage(probe.stdout)) {
      const direct = /\.png$/i.test(file.path) ? flatPngFindings(file.path, target.absPath) : undefined;
      if (direct) findings.push(...direct);
      else if (canMeasureFlat(file.path, info.pixFmt)) {
        // Advisory: a run that cannot finish adds nothing.
        const stats = await run("ffmpeg", flatStatsArgs(realPath), PROBE_LIMITS);
        if (!("file" in stats) && stats.ok) findings.push(...flatStatsFindings(file.path, stats.stderr));
      }
    }
  }
  const wanted = expected?.alpha;
  if (wanted === undefined || file.kind === "audio" || !info.hasVideo) {
    return done(image ? findings : [...findings, ...detectionFindings(file.path, decode.stderr)], unverified);
  }
  if (!image) {
    findings.push(...detectionFindings(file.path, decode.stderr));
    if (!wanted && provablyOpaque(probe.stdout)) {
      file.hasAlpha = false;
      return done(findings);
    }
    return skipped("alpha-unverified", "Transparency is only verified for images (omit expect.alpha for standard video files).");
  }
  const alphaCapable = ALPHA_PIX_FMT.test(info.pixFmt ?? "");
  if (!alphaCapable && /\.avif$/i.test(file.path)) {
    return skipped("alpha-unverified", "AVIF auxiliary alpha streams are not verified by primary-stream inspection.");
  }
  let transparent = false;
  if (alphaCapable) {
    const mask = await run("ffmpeg", alphaArgs(realPath, isAnimatedImage(probe.stdout)), PROBE_LIMITS);
    if ("file" in mask) return { ...mask, findings: [...findings, ...mask.findings] };
    if (!mask.ok) return skipped("alpha-unverified", "ffmpeg could not inspect the alpha channel.");
    transparent = hasTransparency(mask.stderr);
  }
  file.hasAlpha = transparent;
  if (transparent !== wanted) {
    const message = wanted ? "Expected transparency, but every pixel is opaque." : "Expected no transparency.";
    findings.push(blocker(file.path, "alpha", message));
  }
  return done(findings, unverified);
}

const sameStat = (a: Stats, b: Stats): boolean =>
  a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.ino === b.ino;

async function checkFile(
  target: Target, expected: QaExpect | undefined, deps: QaRunnerDeps, deadline: number,
): Promise<Checked> {
  const file: QaFileResult = { path: target.path, kind: mediaKindOf(target.path) };
  if (Date.now() >= deadline) return { file, findings: [budgetWarning(file.path)], incomplete: true };
  const failed = (code: string, message: string): Checked =>
    ({ file, findings: [blocker(file.path, code, message)], incomplete: false });
  const stat = statSync(target.absPath, { throwIfNoEntry: false });
  if (!stat) {
    file.missing = true;
    return failed("missing-file", "File does not exist.");
  }
  if (!stat.isFile()) return failed("unreadable", "Not a regular file.");

  const hash = async () => {
    try {
      return await hashFile(target.absPath, deps.signal, deps.maxHashBytes ?? MAX_HASH_BYTES);
    } catch (error) {
      deps.signal?.throwIfAborted();
      return error instanceof QaOversizeError ? error : undefined;
    }
  };
  const before = await hash();
  if (before instanceof QaOversizeError) {
    return { file, findings: [warning(file.path, "too-large", `${before.message} It was not analyzed.`)], incomplete: true };
  }
  if (!before) return failed("unreadable", "File could not be read.");

  let checked: Checked;
  let decoded = false;
  if (before.sizeBytes === 0) checked = failed("empty-file", "File is empty.");
  else if (PLAYLIST_PATTERN.test(target.path)) checked = failed("playlist", "Playlist files are not accepted; check the media itself.");
  else if (isContainer(target.path)) {
    decoded = true;
    checked = { file, ...checkContainer(target.absPath, file.path) };
  } else if (file.kind === "other") {
    const note = warning(file.path, "hash-only", "Not a media file: only its hash was recorded, no technical analysis ran.");
    checked = { file, findings: [note], incomplete: true };
  } else {
    decoded = true;
    checked = await analyze(target, file, expected, deps, deadline);
  }

  // Without analysis there is nothing to bracket: one hash and an unchanged stat suffice.
  const settled = decoded ? statSync(target.absPath, { throwIfNoEntry: false }) : stat;
  const after = decoded ? await hash() : before;
  if (after && !(after instanceof QaOversizeError) && after.sha256 === before.sha256 && after.sizeBytes === before.sizeBytes) {
    Object.assign(file, before);
    const audit = readExportAudit(deps.workspaceRoot, file.path, before.sha256);
    checked.findings.push(...audit.findings);
    if (audit.incomplete) checked.incomplete = true;
    const current = statSync(target.absPath, { throwIfNoEntry: false });
    if (settled && current && sameStat(settled, current)) deps.onProof?.(target.absPath, current, before.sha256);
    else if (!decoded) changed();
  } else changed();
  return checked;

  function changed(): void {
    checked.findings.push(warning(file.path, "changed-during-check", "File changed during the check; no proof was stored."));
    checked.incomplete = true;
  }
}

/** A service daemon's PATH often omits where FFmpeg lives, so the doctor's folders are searched too. */
export function hostFinder({ host, signal }: Pick<QaRunnerDeps, "host" | "signal">): (name: string) => Promise<string | undefined> {
  const doctor = createDoctorDeps(host);
  const { platform, env, existsSync } = doctor;
  const extraDirs = extraPathDirs(doctor);
  return (name) => findOnPath(name, { platform, env, existsSync, extraDirs, ...(signal ? { signal } : {}) });
}

export async function runQaCheck(input: QaCheckInput, deps: QaRunnerDeps): Promise<QaResult> {
  // Resolve everything first so an unsafe path fails the call before any work runs.
  const targets = new Map(input.files.map((name) => {
    const target = resolveTarget(deps.workspaceRoot, name);
    return [target.path, target];
  }));
  const deadline = Date.now() + (deps.totalTimeoutMs ?? TOTAL_TIMEOUT_MS);
  const find = deps.find ?? hostFinder(deps);
  const found = new Map<string, Promise<string | undefined>>();
  const shared: QaRunnerDeps = {
    ...deps,
    find: (name) => found.get(name) ?? found.set(name, find(name)).get(name)!,
  };
  const slow = (target: Target): number => Number(["video", "audio"].includes(mediaKindOf(target.path)));
  // Cheap files go first, so what they do not use is left for the decodes.
  const queue = [...targets.values()].sort((a, b) => slow(a) - slow(b));
  const results = new Map<Target, Checked>();
  const capped: Target[] = [];
  const outOfBudget = (check: Checked) => check.findings.find((entry) => entry.code === "time-budget");
  for (const [index, target] of queue.entries()) {
    deps.signal?.throwIfAborted();
    // An equal share of what is left, so one slow file cannot starve the rest.
    const share = Math.max(MIN_FILE_BUDGET_MS, Math.floor((deadline - Date.now()) / (queue.length - index)));
    const limit = Math.min(deadline, Date.now() + share);
    const check = await checkFile(target, input.expect, shared, limit);
    results.set(target, check);
    if (limit < deadline && outOfBudget(check)) capped.push(target);
  }
  for (const target of capped) {
    deps.signal?.throwIfAborted();
    if (Date.now() < deadline) results.set(target, await checkFile(target, input.expect, shared, deadline));
    else {
      outOfBudget(results.get(target)!)!.message =
        "This file outlasted its per-file time limit and the total time budget ran out before a retry.";
    }
  }
  const checks = [...targets.values()].map((target) => results.get(target)!);
  for (const check of checks) {
    check.file.status = check.findings.some((entry) => entry.severity === "blocker") ? "fail"
      : check.incomplete ? "incomplete" : "pass";
  }
  const files = checks.map((check) => check.file);
  for (const { path, finding } of dimensionFindings(files)) {
    checks.find((check) => check.file.path === path)!.findings.push(finding);
  }
  const status = files.some((file) => file.status === "fail") ? "fail"
    : files.some((file) => file.status === "incomplete") ? "incomplete" : "pass";
  return { status, files, findings: checks.flatMap((check) => check.findings) };
}
