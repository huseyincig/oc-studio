import { lstatSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { writeFileAtomicSync } from "../doctor/doctor-config-patch.js";
import { workspaceTarget } from "./qa-runner.js";
import type { QaFileHash, QaMediaMetadata, QaReportStatus, QaResult } from "./qa-types.js";

export const QA_REPORT_NAME = "qa-report.json";
export const MAX_QA_REPORT_BYTES = 64 * 1024;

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
  ["", /^projects\/[^/]+\//.exec(reportPath)?.[0] ?? "", reportPath.slice(0, reportPath.lastIndexOf("/") + 1)];

/** Removes `files[].status` verdicts given for bytes that changed or no longer pass. */
function demoteFileVerdicts(files: unknown, stale: string[]): { files: unknown; demoted: unknown[] } {
  const demoted: unknown[] = [];
  if (!Array.isArray(files)) return { files, demoted };
  const kept = files.map((entry) => {
    if (!isRecord(entry) || typeof entry.path !== "string" || !("status" in entry)) return entry;
    const { status, ...rest } = entry;
    const path = entry.path;
    // Entries may be project- or folder-relative, so a suffix match errs towards demoting.
    if (!stale.some((checked) => checked === path || checked.endsWith(`/${path}`))) return entry;
    demoted.push({ path, status });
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
): { merged: Record<string, unknown>; demotedVerdict: boolean } {
  const merged: Record<string, unknown> = isRecord(existing) ? { ...existing } : {};
  const proofs = new Map(proofsOf(merged).map((proof) => [proof.path, proof]));
  let proofChanged = false;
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
    ...prior.filter((entry) => !(isRecord(entry) && entry.source === "oc_qa_check" && rechecked.has(String(entry.asset)))),
    ...result.findings,
  ];

  // A verdict given for other, unprovable or technically failing bytes must not look current.
  const invalidated = result.files.some((file) => !file.sha256 || (file.status ?? result.status) !== "pass");
  const demotedReport = (proofChanged || invalidated) && ("pass" in merged || "status" in merged);
  const perFile = demoteFileVerdicts(merged.files, staleFiles);
  const demotedVerdict = demotedReport || perFile.demoted.length > 0;
  if (demotedVerdict) {
    merged.previousVerdict = {
      ...(demotedReport && "pass" in merged ? { pass: merged.pass } : {}),
      ...(demotedReport && "status" in merged ? { status: merged.status } : {}),
      ...(perFile.demoted.length > 0 ? { files: perFile.demoted } : {}),
      demotedAt: now,
    };
    if (demotedReport) {
      delete merged.pass;
      delete merged.status;
    }
    if (perFile.demoted.length > 0) merged.files = perFile.files;
  }
  return { merged, demotedVerdict };
}

/** Returns the workspace-relative report path for the checked (workspace-relative) files. */
export function resolveQaReportPath(workspaceRoot: string, files: string[], reportPath?: string): string {
  let path = reportPath;
  if (path === undefined) {
    const projects = new Set(files.map((file) => /^projects\/([^/]+)\/./.exec(file)?.[1]));
    const [project] = projects;
    if (projects.size !== 1 || !project) {
      throw new Error("Files span several projects or lie outside projects/<id>/; pass an explicit reportPath.");
    }
    path = `projects/${project}/qa/${QA_REPORT_NAME}`;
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
): Promise<{ demotedVerdict: boolean; reportStatus: QaReportStatus }> {
  const absPath = join(resolve(workspaceRoot), reportPath);
  const write = (): { demotedVerdict: boolean; reportStatus: QaReportStatus } => {
    const { merged, demotedVerdict } = mergeQaReport(readReport(workspaceRoot, reportPath), result, now);
    const content = `${JSON.stringify(merged, null, 2)}\n`;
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
