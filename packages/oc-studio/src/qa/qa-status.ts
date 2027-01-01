/** Compares the proofs stored in qa-report.json rows with the files on disk now. */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import type { Stats } from "node:fs";
import { resolve } from "node:path";
import { resolveWorkspacePath } from "../path-containment.js";
import { hashFile } from "./qa-hash.js";
import {
  MAX_QA_REPORT_BYTES, QA_REPORT_NAME, baselineOf, checkedOf, entryBases, hashBaselineFile, isRecord, mediaMetadataOf,
  proofsOf, statusOf,
} from "./qa-report.js";
import type { AssetQaStatus, QaChecks, QaFileHash, QaJudgement } from "./qa-types.js";
import { referenceReviewOf } from "./qa-compare-proofs.js";
import { checksOf, isVisualMedia, judge, signalsOf } from "./qa-verdict.js";

const MAX_CACHE_ENTRIES = 128;
const MAX_LISTING_BYTES = 512 * 1024 * 1024;

export interface QaStatusOptions {
  hash?: typeof hashFile;
  maxBytes?: number;
}

interface Listing {
  workspaceRoot: string;
  signal: AbortSignal | undefined;
  hash: typeof hashFile;
  remaining: number;
}

const cache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

// Windows callers pass both separator styles for the same file.
const cacheKey = (absPath: string, stat: Stats): string =>
  JSON.stringify([resolve(absPath.replace(/\\/g, "/")), stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino]);

function remember(key: string, sha256: string): void {
  cache.delete(key);
  cache.set(key, sha256);
  if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
}

/** Records a hash already taken for these exact bytes, so listings need not read them again. */
export function seedHashCache(absPath: string, stat: Stats, sha256: string): void {
  remember(cacheKey(absPath, stat), sha256);
}

/** A regular, contained, non-symlink file, or undefined. */
function containedFile(workspaceRoot: string, path: string): { absPath: string; stat: Stats } | undefined {
  try {
    const absPath = resolveWorkspacePath(workspaceRoot, path);
    const stat = absPath === undefined ? undefined : lstatSync(absPath);
    return absPath !== undefined && stat?.isFile() ? { absPath, stat } : undefined;
  } catch {
    return undefined;
  }
}

async function cachedHash(absPath: string, stat: Stats, listing: Listing): Promise<string | undefined> {
  const key = cacheKey(absPath, stat);
  const hit = cache.get(key);
  if (hit !== undefined) {
    remember(key, hit);
    return hit;
  }
  const pending = inFlight.get(key);
  // Another caller's abort or failure is not ours; fall through and hash again.
  if (pending) {
    const shared = await pending.catch(() => undefined);
    if (shared !== undefined) return shared;
  }
  listing.signal?.throwIfAborted();
  if (stat.size > listing.remaining) return undefined;
  listing.remaining -= stat.size;
  const run = listing.hash(absPath, listing.signal).then(({ sha256 }) => sha256);
  inFlight.set(key, run);
  try {
    const sha256 = await run;
    remember(key, sha256);
    return sha256;
  } finally {
    if (inFlight.get(key) === run) inFlight.delete(key);
  }
}

async function fileStatus(proof: QaFileHash, listing: Listing): Promise<AssetQaStatus["files"][number]["hashStatus"]> {
  const found = containedFile(listing.workspaceRoot, proof.path);
  if (!found) return "missing";
  if (typeof proof.sizeBytes === "number" && proof.sizeBytes !== found.stat.size) return "changed";
  try {
    const sha256 = await cachedHash(found.absPath, found.stat, listing);
    return sha256 === undefined ? "unchecked" : sha256 === proof.sha256 ? "match" : "changed";
  } catch {
    listing.signal?.throwIfAborted();
    return "unchecked";
  }
}

type FileEntry = AssetQaStatus["files"][number];

interface Report {
  qa: AssetQaStatus;
  /** Per-file status keyed by workspace-relative path, for the deliverable rows. */
  files: Map<string, FileEntry>;
  /** A brief, concept or storyboard changed since the technical check. */
  outdated: boolean;
  mtimeMs: number;
}

const unavailable = (): Report => ({
  qa: { hashStatus: "unavailable", stale: false, files: [] }, files: new Map(), outdated: false, mtimeMs: 0,
});

const judged = (source: QaJudgement & { checks?: QaChecks | undefined }): QaJudgement & { checks?: QaChecks } => ({
  ...(source.verdict ? { verdict: source.verdict } : {}),
  ...(source.verdictIssue ? { verdictIssue: source.verdictIssue } : {}),
  ...(source.checks ? { checks: source.checks } : {}),
});

/** `files[]` entries as written by the reviewer. */
const reviewedOf = (report: Record<string, unknown>): Array<Record<string, unknown> & { path: string }> =>
  Array.isArray(report.files)
    ? report.files.filter((entry): entry is Record<string, unknown> & { path: string } =>
      isRecord(entry) && typeof entry.path === "string")
    : [];

/**
 * Verdict of the report (no path) or of one file. A file with any verdict of its own never
 * inherits the report's, so an unreadable or contradicting entry cannot turn into a pass.
 */
function reviewer(
  report: Record<string, unknown>,
  listed: (entry: string) => string,
  paths: string[],
  proofs: { workspaceRoot: string; bases: string[] },
) {
  const entries = new Map<string, Array<Record<string, unknown>>>();
  for (const entry of reviewedOf(report)) {
    const path = listed(entry.path);
    entries.set(path, [...(entries.get(path) ?? []), entry]);
  }
  const technical = isRecord(report.technical) ? report.technical : {};
  const technicalFiles = isRecord(technical.files) ? technical.files : {};
  const signals = signalsOf(report);
  const checks = checksOf(report.checks);
  const deliverables = [...new Set([...paths, ...entries.keys()].filter(isVisualMedia))];
  const visual = deliverables.length > 0;
  const references = referenceReviewOf(report, undefined, { ...proofs, deliverables });
  return {
    paths: [...entries.keys()],
    report: () => judged({
      ...judge(signals, { technical: statusOf(technical.status), checks, visual, references }), checks,
    }),
    file: (path: string) => {
      // A legacy `checked` path may still be project-relative here.
      const key = listed(path);
      const own = entries.get(key) ?? [];
      const ownSignals = own.flatMap(signalsOf);
      const merged = own.reduce<QaChecks | undefined>(
        (all, entry) => (checksOf(entry.checks) ? { ...all, ...checksOf(entry.checks) } : all), checks,
      );
      const status = statusOf(technicalFiles[key]);
      const inherited = ownSignals.length === 0;
      return judged({
        ...judge(inherited ? signals : ownSignals, {
          technical: inherited && statusOf(technical.status) === "fail" ? "fail" : status,
          checks: merged, visual: isVisualMedia(path),
          references: referenceReviewOf(report, own, { ...proofs, deliverables: [key] }),
        }),
        checks: merged,
      });
    },
  };
}

/** Reads through one descriptor, so a file swapped or grown after the check is refused. */
function readBounded(absPath: string): { content: string; mtimeMs: number } | undefined {
  // Windows has no O_NOFOLLOW; the earlier lstat check is all it gets there.
  const fd = openSync(absPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_QA_REPORT_BYTES) return undefined;
    const buffer = Buffer.alloc(MAX_QA_REPORT_BYTES + 1);
    let length = 0;
    let read = 0;
    do {
      read = readSync(fd, buffer, length, buffer.length - length, null);
      length += read;
    } while (read > 0 && length < buffer.length);
    if (length > MAX_QA_REPORT_BYTES) return undefined;
    return { content: buffer.toString("utf8", 0, length), mtimeMs: stat.mtimeMs };
  } finally {
    closeSync(fd);
  }
}

/** Report paths are untrusted text: only plain workspace-relative ones are published. */
const isRelativePath = (path: string): boolean =>
  !/^(?:[\\/]|[a-z]:)/i.test(path) && !path.split(/[\\/]/).includes("..");

async function readReportStatus(reportPath: string, listing: Listing, rowPaths: Set<string>): Promise<Report> {
  const found = containedFile(listing.workspaceRoot, reportPath);
  if (!found) return unavailable();
  let report: unknown;
  let mtimeMs: number;
  try {
    const read = readBounded(found.absPath);
    if (!read) return unavailable();
    mtimeMs = read.mtimeMs;
    report = JSON.parse(read.content.replace(/^\uFEFF/, ""));
  } catch {
    return unavailable();
  }
  if (!isRecord(report)) return unavailable();

  const proofs = new Map(proofsOf(report).map((proof) => [proof.path, proof]));
  const bases = entryBases(reportPath);
  const proven = (entry: string): string | undefined => bases.map((base) => base + entry).find((path) => proofs.has(path));
  const listed = (entry: string): string =>
    proven(entry) ?? bases.map((base) => base + entry).find((path) => rowPaths.has(path)) ?? entry;
  const checked = checkedOf(report).map((entry) => proven(entry) ?? entry);
  const review = reviewer(report, listed, [...checked, ...proofs.keys()], {
    workspaceRoot: listing.workspaceRoot, bases,
  });

  const statuses = new Map<string, FileEntry["hashStatus"]>();
  let overBudget = false;
  for (const path of new Set([...checked, ...proofs.keys()].filter(isRelativePath))) {
    listing.signal?.throwIfAborted();
    const proof = proofs.get(path);
    const status = proof ? await fileStatus(proof, listing) : "unchecked";
    if (proof && status === "unchecked") overBudget = true;
    statuses.set(path, status);
  }

  const hasUnsafeProof = [...proofs.keys()].some((path) => !isRelativePath(path));
  const outdated = baselineOf(report)
    .some((entry) => hashBaselineFile(listing.workspaceRoot, entry.path) !== entry.sha256);
  const stale = outdated || hasUnsafeProof
    || [...statuses.values()].some((status) => status === "changed" || status === "missing");
  const verified = checked.length > 0 && checked.every((path) => statuses.get(path) === "match");
  const entry = (path: string, hashStatus: FileEntry["hashStatus"], proof = proofs.get(path)): FileEntry => ({
    path,
    hashStatus,
    ...review.file(path),
    ...(hashStatus === "match" && proof ? mediaMetadataOf(proof) : {}),
  });
  const files = new Map<string, FileEntry>();
  for (const [path, hashStatus] of statuses) files.set(listed(path), entry(listed(path), hashStatus, proofs.get(path)));
  for (const path of review.paths) {
    if (isRelativePath(path) && !files.has(path)) files.set(path, entry(path, "unchecked"));
  }
  return {
    qa: {
      hashStatus: stale ? "stale" : overBudget ? "unavailable" : verified ? "verified" : "unverified",
      stale,
      ...(outdated ? { outdated } : {}),
      ...review.report(),
      files: [...statuses].map(([path, hashStatus]) => entry(path, hashStatus)),
    },
    files,
    outdated,
    mtimeMs,
  };
}

function deliverableStatus(reportPath: string, file: FileEntry, outdated: boolean): AssetQaStatus {
  const stale = outdated || file.hashStatus === "changed" || file.hashStatus === "missing";
  return {
    hashStatus: stale ? "stale" : file.hashStatus === "match" ? "verified" : "unverified",
    stale,
    ...(outdated ? { outdated } : {}),
    ...judged(file),
    reportPath,
    files: [file],
  };
}

const isReportPath = (path: string): boolean => path.slice(path.lastIndexOf("/") + 1) === QA_REPORT_NAME;

export async function annotateQaStatus(
  workspaceRoot: string,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
  options: QaStatusOptions = {},
): Promise<Record<string, unknown>[]> {
  const listing: Listing = {
    workspaceRoot, signal, hash: options.hash ?? hashFile, remaining: options.maxBytes ?? MAX_LISTING_BYTES,
  };
  const paths = rows.map((row) => (typeof row.path === "string" ? row.path : ""));
  const rowPaths = new Set(paths);
  const reports = new Map<string, Report>();
  // Sequential, so one listing never hashes many large files at once.
  for (const path of paths.filter(isReportPath)) {
    signal?.throwIfAborted();
    reports.set(path, await readReportStatus(path, listing, rowPaths));
  }

  const deliverables = new Map<string, AssetQaStatus>();
  const oldestFirst = [...reports].sort(([a, left], [b, right]) => left.mtimeMs - right.mtimeMs || a.localeCompare(b));
  for (const [reportPath, report] of oldestFirst) {
    for (const [path, file] of report.files) deliverables.set(path, deliverableStatus(reportPath, file, report.outdated));
  }

  return rows.map((row, index) => {
    const path = paths[index]!;
    const report = reports.get(path)?.qa;
    if (report) return { ...row, qa: report };
    const qa = deliverables.get(path);
    if (!qa) return row;
    const file = qa.files[0]!;
    return { ...(file.hashStatus === "match" ? mediaMetadataOf(file) : {}), ...row, qa };
  });
}
