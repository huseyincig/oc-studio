/** Compares the proofs stored in qa-report.json rows with the files on disk now. */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import type { Stats } from "node:fs";
import { resolve } from "node:path";
import { resolveWorkspacePath } from "../path-containment.js";
import { hashFile } from "./qa-hash.js";
import {
  MAX_QA_REPORT_BYTES, QA_REPORT_NAME, checkedOf, entryBases, isRecord, mediaMetadataOf, proofsOf, statusOf,
} from "./qa-report.js";
import type { AssetQaStatus, QaFileHash, QaReportStatus } from "./qa-types.js";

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
  mtimeMs: number;
}

const unavailable = (): Report => ({
  qa: { hashStatus: "unavailable", stale: false, files: [] }, files: new Map(), mtimeMs: 0,
});

const withVerdict = (verdict: QaReportStatus | undefined): { verdict?: QaReportStatus } =>
  verdict ? { verdict } : {};

/** `files[].status` entries as written by the reviewer. */
const reviewedOf = (report: Record<string, unknown>): Array<{ path: string; verdict: QaReportStatus | undefined }> =>
  Array.isArray(report.files)
    ? report.files.flatMap((entry) =>
      isRecord(entry) && typeof entry.path === "string" ? [{ path: entry.path, verdict: statusOf(entry.status) }] : [])
    : [];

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
  const reviewed = new Map(reviewedOf(report).map((entry) => [listed(entry.path), entry.verdict]));
  const verdict = statusOf(report.status);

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
  const stale = hasUnsafeProof || [...statuses.values()].some((status) => status === "changed" || status === "missing");
  const verified = checked.length > 0 && checked.every((path) => statuses.get(path) === "match");
  const entry = (path: string, hashStatus: FileEntry["hashStatus"], proof = proofs.get(path)): FileEntry => ({
    path,
    hashStatus,
    ...withVerdict(reviewed.get(path) ?? verdict),
    ...(hashStatus === "match" && proof ? mediaMetadataOf(proof) : {}),
  });
  const files = new Map<string, FileEntry>();
  for (const [path, hashStatus] of statuses) files.set(listed(path), entry(listed(path), hashStatus, proofs.get(path)));
  for (const path of reviewed.keys()) {
    if (isRelativePath(path) && !files.has(path)) files.set(path, entry(path, "unchecked"));
  }
  return {
    qa: {
      hashStatus: stale ? "stale" : overBudget ? "unavailable" : verified ? "verified" : "unverified",
      stale,
      ...withVerdict(verdict),
      files: [...statuses].map(([path, hashStatus]) => entry(path, hashStatus)),
    },
    files,
    mtimeMs,
  };
}

function deliverableStatus(reportPath: string, file: FileEntry): AssetQaStatus {
  const stale = file.hashStatus === "changed" || file.hashStatus === "missing";
  return {
    hashStatus: file.hashStatus === "match" ? "verified" : stale ? "stale" : "unverified",
    stale,
    ...withVerdict(file.verdict),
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
    for (const [path, file] of report.files) deliverables.set(path, deliverableStatus(reportPath, file));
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
