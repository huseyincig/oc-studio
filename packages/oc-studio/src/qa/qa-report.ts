import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { writeFileAtomicSync } from "../doctor/doctor-config-patch.js";
import { resolveWorkspacePath } from "../path-containment.js";
import { retireCompareProofs } from "./qa-compare-proofs.js";
import { EXPORT_AUDIT_SOURCE } from "./qa-export-audit.js";
import { workspaceTarget } from "./qa-runner.js";
import type { QaBaselineEntry, QaFileHash, QaMediaMetadata, QaReportStatus, QaResult } from "./qa-types.js";

export const QA_REPORT_NAME = "qa-report.json";
export const MAX_QA_REPORT_BYTES = 64 * 1024;
/** Spans stop short of the cap so a reviewer can still add a verdict to the report. */
const SPAN_BUDGET_BYTES = MAX_QA_REPORT_BYTES - 8 * 1024;
/** Project documents a review is judged against; `decisions.md` records outcomes and is not one. */
const BASELINE_NAMES = ["brief.md", "concepts.md", "storyboard.md"];
const MAX_BASELINE_BYTES = 1024 * 1024;
const MAX_BASELINE_ENTRIES = 48;
/** `projects/<slug>/`, at the top or under client folders; no `.` or `..` segments up to it. */
export const PROJECT_ROOT = /^(?:(?!\.\.?\/)[^/]+\/)*?projects\/(?!\.\.?\/)[^/]+\//;
/** Any of these marks a report a reviewer has judged. */
const REVIEWER_KEYS = ["pass", "status", "verdict", "checks"];
/** Moved along with a demoted verdict. */
const FILE_REVIEWER_KEYS = [...REVIEWER_KEYS, "notes", "referenceCompareReason"];

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const checkedOf = (report: Record<string, unknown>): string[] =>
  Array.isArray(report.checked) ? report.checked.filter((entry): entry is string => typeof entry === "string") : [];

export const proofsOf = (report: Record<string, unknown>): QaFileHash[] =>
  Array.isArray(report.fileHashes)
    ? report.fileHashes.filter((entry): entry is QaFileHash =>
      isRecord(entry) && typeof entry.path === "string" && typeof entry.sha256 === "string")
    : [];

/** Valid measurements only: stored reports are editable text. */
export function mediaMetadataOf(source: QaMediaMetadata): QaMediaMetadata {
  const out: QaMediaMetadata = {};
  for (const key of ["width", "height", "durationSec", "fps"] as const) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) out[key] = value;
  }
  const codec = typeof source.codec === "string" ? source.codec.trim().slice(0, 24) : "";
  if (codec) out.codec = codec;
  return out;
}

const STATUSES: readonly unknown[] = ["pass", "fail", "incomplete"];

export const statusOf = (value: unknown): QaReportStatus | undefined =>
  STATUSES.includes(value) ? (value as QaReportStatus) : undefined;

/** Folders a legacy report entry may be relative to: workspace, project or report folder. */
export const entryBases = (reportPath: string): string[] =>
  ["", PROJECT_ROOT.exec(reportPath)?.[0] ?? "", reportPath.slice(0, reportPath.lastIndexOf("/") + 1)];

export const baselineOf = (report: Record<string, unknown>): QaBaselineEntry[] =>
  Array.isArray(report.baseline)
    ? report.baseline.filter((entry): entry is QaBaselineEntry =>
      isRecord(entry) && typeof entry.path === "string" && typeof entry.sha256 === "string"
      && BASELINE_NAMES.includes(basename(entry.path))).slice(0, MAX_BASELINE_ENTRIES)
    : [];

/** Hash of a small, contained, regular baseline document, or undefined. */
export function hashBaselineFile(workspaceRoot: string, path: string): string | undefined {
  try {
    const absPath = resolveWorkspacePath(workspaceRoot, path);
    const stat = absPath === undefined ? undefined : lstatSync(absPath);
    if (absPath === undefined || !stat?.isFile() || stat.size > MAX_BASELINE_BYTES) return undefined;
    return createHash("sha256").update(readFileSync(absPath)).digest("hex");
  } catch {
    return undefined;
  }
}

/** Current baseline of every project this report has checked. */
function currentBaseline(workspaceRoot: string, paths: string[]): QaBaselineEntry[] {
  const projects = new Set(paths.flatMap((path) => PROJECT_ROOT.exec(path)?.[0] ?? []));
  return [...projects].sort().flatMap((project) => BASELINE_NAMES.flatMap((name) => {
    const sha256 = hashBaselineFile(workspaceRoot, project + name);
    return sha256 ? [{ path: project + name, sha256 }] : [];
  })).slice(0, MAX_BASELINE_ENTRIES);
}

/** Removes `files[]` verdicts given for bytes or a brief that changed, or that no longer pass. */
function demoteFileVerdicts(files: unknown, isStale: (path: string) => boolean): { files: unknown; demoted: unknown[] } {
  const demoted: unknown[] = [];
  if (!Array.isArray(files)) return { files, demoted };
  const kept = files.map((entry) => {
    if (!isRecord(entry) || typeof entry.path !== "string") return entry;
    if (!REVIEWER_KEYS.some((key) => key in entry) || !isStale(entry.path)) return entry;
    const rest = { ...entry };
    const verdict: Record<string, unknown> = { path: entry.path };
    for (const key of FILE_REVIEWER_KEYS.filter((name) => name in rest)) {
      verdict[key] = rest[key];
      delete rest[key];
    }
    demoted.push(verdict);
    return rest;
  });
  return { files: kept, demoted };
}

/** Latest status of every file the report has ever recorded, and the worst of them. */
function mergeTechnical(previous: unknown, result: QaResult, now: string) {
  const stored = isRecord(previous) && isRecord(previous.files) ? Object.entries(previous.files) : [];
  const files = new Map(stored.filter((entry): entry is [string, QaReportStatus] => STATUSES.includes(entry[1])));
  for (const file of result.files) files.set(file.path, file.status ?? result.status);
  const all = [...files.values()];
  const status: QaReportStatus = all.includes("fail") ? "fail" : all.includes("incomplete") ? "incomplete" : "pass";
  return { status, checkedAt: now, files: Object.fromEntries(files) };
}

/** Merges a technical check into a report without ever writing a reviewer verdict. */
export function mergeQaReport(
  existing: unknown,
  result: QaResult,
  now: string,
  /** The documents as they are now; omit to leave the stored baseline alone. */
  baseline?: QaBaselineEntry[],
  /** Reference images to list; a new one means earlier verdicts never compared it. */
  references?: { reportPath: string; paths: string[] },
): { merged: Record<string, unknown>; demotedVerdict: boolean } {
  const merged: Record<string, unknown> = isRecord(existing) ? { ...existing } : {};
  const baselineChanged = baseline !== undefined && baselineOf(merged)
    .some((old) => !baseline.some((entry) => entry.path === old.path && entry.sha256 === old.sha256));
  if (baseline?.length) merged.baseline = baseline;
  else if (baseline) delete merged.baseline;
  const proofs = new Map(proofsOf(merged).map((proof) => [proof.path, proof]));
  let proofChanged = false;
  const revised = result.files.some((file) => {
    const before = proofs.get(file.path);
    return !!before && !!file.sha256 && before.sha256 !== file.sha256;
  });
  const staleFiles: string[] = [];
  for (const file of result.files) {
    const changed = !file.sha256 || proofs.get(file.path)?.sha256 !== file.sha256;
    if (changed || (file.status ?? result.status) !== "pass") staleFiles.push(file.path);
    if (!file.sha256) continue;
    if (changed) proofChanged = true;
    proofs.set(file.path, {
      path: file.path, sha256: file.sha256, sizeBytes: file.sizeBytes ?? 0, checkedAt: now,
      // ffprobe gives a still a nominal duration; only animated pictures also have a frame rate.
      ...mediaMetadataOf(file.kind === "image" && !file.fps ? { ...file, durationSec: undefined } : file),
    });
  }

  const rechecked = new Set(result.files.map((file) => file.path));
  const prior = Array.isArray(merged.findings) ? merged.findings : merged.findings === undefined ? [] : [merged.findings];
  merged.checked = [...new Set([...checkedOf(merged), ...result.files.filter((file) => !file.missing).map((file) => file.path)])];
  merged.fileHashes = [...proofs.values()];
  merged.technical = mergeTechnical(merged.technical, result, now);
  merged.findings = [
    ...prior.filter((entry) => !(isRecord(entry) && (entry.source === "oc_qa_check" || entry.source === EXPORT_AUDIT_SOURCE)
      && rechecked.has(String(entry.asset)))),
    ...result.findings,
  ];

  // A verdict given for other, unprovable or technically failing bytes must not look current.
  const invalidated = result.files.some((file) => !file.sha256 || (file.status ?? result.status) !== "pass");
  const newReference = !!references && addReferences(merged, references.reportPath, references.paths);
  const allStale = baselineChanged || newReference;
  const demotedReport = (proofChanged || invalidated || allStale) && REVIEWER_KEYS.some((key) => key in merged);
  // Entries may be project- or folder-relative, so a suffix match errs towards demoting.
  const perFile = demoteFileVerdicts(merged.files, (path) =>
    allStale || staleFiles.some((checked) => checked === path || checked.endsWith(`/${path}`)));
  const demotedVerdict = demotedReport || perFile.demoted.length > 0;
  if (demotedVerdict) {
    const previous: Record<string, unknown> = {};
    if (demotedReport) {
      for (const key of FILE_REVIEWER_KEYS.filter((name) => name in merged)) {
        previous[key] = merged[key];
        delete merged[key];
      }
    }
    if (perFile.demoted.length > 0) {
      previous.files = perFile.demoted;
      merged.files = perFile.files;
    }
    merged.previousVerdict = { ...previous, demotedAt: now };
  }
  if (revised) retireCompareProofs(merged);
  return { merged, demotedVerdict };
}

/** Appends tracked references the report does not list yet; checked files are not references. */
function addReferences(report: Record<string, unknown>, reportPath: string, paths: string[]): boolean {
  const listed = Array.isArray(report.references) ? report.references : report.references ? [report.references] : [];
  const bases = entryBases(reportPath);
  const known = new Set(checkedOf(report));
  for (const entry of listed) {
    const path = isRecord(entry) ? entry.path : entry;
    if (typeof path !== "string") continue;
    const posix = path.replace(/\\/g, "/").replace(/^\.\//, "");
    for (const base of bases) known.add(base + posix);
  }
  const added = [...new Set(paths)].filter((path) => !known.has(path));
  if (added.length > 0) report.references = [...listed, ...added];
  return added.length > 0;
}

const spansIn = (finding: unknown): unknown[] =>
  isRecord(finding) && finding.source === "oc_qa_check" && Array.isArray(finding.spans) ? finding.spans : [];

const serialize = (report: Record<string, unknown>): string => `${JSON.stringify(report, null, 2)}\n`;

/** Keeps at most `limit` spans per finding and counts the ones dropped, now or earlier. */
function limitSpans(report: Record<string, unknown>, limit: number): Record<string, unknown> {
  const findings = (report.findings as unknown[]).map((finding) => {
    const spans = spansIn(finding);
    if (spans.length <= limit) return finding;
    const { spans: _all, spansOmitted, ...rest } = finding as Record<string, unknown>;
    return {
      ...rest,
      ...(limit > 0 ? { spans: spans.slice(0, limit) } : {}),
      spansOmitted: (Number(spansOmitted) || 0) + spans.length - limit,
    };
  });
  return { ...report, findings };
}

/** Serializes a report, giving every finding the same largest span allowance that fits. */
function serializeWithinBudget(report: Record<string, unknown>): string {
  const full = serialize(report);
  if (Buffer.byteLength(full) <= SPAN_BUDGET_BYTES || !Array.isArray(report.findings)) return full;
  let low = 0;
  let high = report.findings.reduce<number>((most, finding) => Math.max(most, spansIn(finding).length), 0);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(serialize(limitSpans(report, middle))) <= SPAN_BUDGET_BYTES) low = middle;
    else high = middle - 1;
  }
  return serialize(limitSpans(report, low));
}

/** Returns the workspace-relative report path for the checked (workspace-relative) files. */
export function resolveQaReportPath(workspaceRoot: string, files: string[], reportPath?: string): string {
  let path = reportPath;
  if (path === undefined) {
    const projects = new Set(files.map((file) => PROJECT_ROOT.exec(file)?.[0]));
    const [project] = projects;
    if (projects.size !== 1 || !project) {
      throw new Error("Files span several projects or lie outside projects/<id>/; pass an explicit reportPath.");
    }
    path = `${project}qa/${QA_REPORT_NAME}`;
  }
  const target = workspaceTarget(workspaceRoot, path);
  if (basename(target.path) !== QA_REPORT_NAME) throw new Error(`reportPath must be named ${QA_REPORT_NAME}.`);
  if (files.includes(target.path)) throw new Error("A QA report cannot check itself.");
  return target.path;
}

function readReport(workspaceRoot: string, reportPath: string): unknown {
  let current = resolve(workspaceRoot);
  let stat;
  for (const segment of reportPath.split("/")) {
    current = join(current, segment);
    stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (stat.isSymbolicLink()) throw new Error(`Refusing to write through a symlink: ${reportPath}`);
  }
  let parsed: unknown;
  try {
    if (stat?.isFile() && stat.size <= MAX_QA_REPORT_BYTES) parsed = JSON.parse(readFileSync(current, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    parsed = undefined;
  }
  if (!isRecord(parsed)) {
    throw new Error(`Existing ${reportPath} is not a JSON object within 64 KB; it was not overwritten. Fix or move it first.`);
  }
  return parsed;
}

const queues = new Map<string, Promise<unknown>>();

/** Read, merge and atomically replace a report, one writer per path in this process. */
export function writeQaReport(
  workspaceRoot: string,
  reportPath: string,
  result: QaResult,
  now: string,
  /** Workspace-relative reference images to list in `references[]`. */
  references: string[] = [],
): Promise<{ demotedVerdict: boolean; reportStatus: QaReportStatus }> {
  const absPath = join(resolve(workspaceRoot), reportPath);
  const write = (): { demotedVerdict: boolean; reportStatus: QaReportStatus } => {
    const existing = readReport(workspaceRoot, reportPath);
    const baseline = currentBaseline(workspaceRoot, [
      reportPath, ...result.files.map((file) => file.path),
      ...(isRecord(existing) ? baselineOf(existing).map((entry) => entry.path) : []),
    ]);
    const { merged, demotedVerdict } = mergeQaReport(existing, result, now, baseline, { reportPath, paths: references });
    const content = serializeWithinBudget(merged);
    if (Buffer.byteLength(content) > MAX_QA_REPORT_BYTES) {
      throw new Error(`${reportPath} would exceed 64 KB; it was not changed. Use another reportPath folder or trim it.`);
    }
    writeFileAtomicSync(absPath, content);
    return { demotedVerdict, reportStatus: (merged.technical as { status: QaReportStatus }).status };
  };
  const next = (queues.get(absPath) ?? Promise.resolve()).then(write, write);
  queues.set(absPath, next);
  const release = (): void => {
    if (queues.get(absPath) === next) queues.delete(absPath);
  };
  next.then(release, release);
  return next;
}
