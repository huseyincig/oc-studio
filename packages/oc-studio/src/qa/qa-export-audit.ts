/** Turns `oc-inkscape` export audit receipts into QA findings. Receipts are untrusted workspace files. */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { isCanonicalPathInside } from "../path-containment.js";
import { warning } from "./qa-media.js";
import type { QaFinding } from "./qa-types.js";

export const EXPORT_AUDIT_SOURCE = "oc-inkscape-audit";
const MAX_RECEIPT_BYTES = 256 * 1024;
/** Keeps a full batch of receipts within the size cap of qa-report.json. */
const MAX_FINDINGS = 8;
const LAYOUT_WARNINGS: ReadonlySet<string> = new Set([
  "text_container_overflow", "leader_leader_crossing", "text_leader_overlap", "text_overlap",
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const clean = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").trim().slice(0, max) : "";

function readReceipt(workspaceRoot: string, path: string): unknown {
  const real = realpathSync(path);
  if (!isCanonicalPathInside(realpathSync(workspaceRoot), real)) throw new Error("outside the workspace");
  const fd = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_RECEIPT_BYTES) throw new Error("not a small regular file");
    const buffer = Buffer.alloc(MAX_RECEIPT_BYTES + 1);
    let length = 0;
    let read = 0;
    do {
      read = readSync(fd, buffer, length, buffer.length - length, null);
      length += read;
    } while (read > 0 && length < buffer.length);
    if (length > MAX_RECEIPT_BYTES) throw new Error("grew while read");
    return JSON.parse(buffer.toString("utf8", 0, length));
  } finally {
    closeSync(fd);
  }
}

function findingOf(issue: unknown, asset: string): QaFinding[] {
  if (!isRecord(issue)) return [];
  const code = clean(issue.code, 64);
  const error = issue.severity === "error";
  if (!error && !(issue.severity === "warning" && LAYOUT_WARNINGS.has(code))) return [];
  const location = clean(issue.elementId, 80);
  return [{
    source: EXPORT_AUDIT_SOURCE,
    severity: error ? "blocker" : "warning",
    code: code || "export-audit",
    message: clean(issue.message, 200) || "Reported by the export audit.",
    asset,
    ...(location ? { location } : {}),
  }];
}

export interface ExportAudit {
  findings: QaFinding[];
  /** A receipt exists, but it does not show a complete audit of these bytes. */
  incomplete: boolean;
}

const auditFinding = (asset: string, severity: QaFinding["severity"], code: string, message: string): QaFinding =>
  ({ source: EXPORT_AUDIT_SOURCE, severity, code, message, asset });

/** The receipt for exactly these bytes; no receipt means nothing to report. */
export function readExportAudit(workspaceRoot: string, asset: string, sha256: string): ExportAudit {
  const none: ExportAudit = { findings: [], incomplete: false };
  if (!/^[a-f0-9]{64}$/.test(sha256)) return none;
  const path = join(workspaceRoot, ".oc-inkscape", "export-audits", `${sha256}.json`);
  try {
    if (!lstatSync(path, { throwIfNoEntry: false })) return none;
  } catch {
    // Something is there but cannot be inspected, so it is treated as unreadable below.
  }
  let receipt: unknown;
  try {
    receipt = readReceipt(workspaceRoot, path);
  } catch {
    receipt = undefined;
  }
  if (!isRecord(receipt) || receipt.schemaVersion !== 1 || receipt.tool !== "oc-inkscape"
    || receipt.sha256 !== sha256 || !Array.isArray(receipt.issues)) {
    const ignored = warning(asset, "export-audit-ignored", "The export audit receipt is unreadable or does not match; it was ignored.");
    return { findings: [ignored], incomplete: true };
  }
  const found = receipt.issues.flatMap((issue) => findingOf(issue, asset))
    .sort((a, b) => Number(a.severity !== "blocker") - Number(b.severity !== "blocker"));
  const findings = found.slice(0, MAX_FINDINGS);
  if (found.length > MAX_FINDINGS) {
    findings.push(auditFinding(asset, "warning", "export-audit-truncated",
      `${found.length - MAX_FINDINGS} more export audit issues are listed in the receipt.`));
  }
  const errors = isRecord(receipt.summary) ? Number(receipt.summary.errors) : 0;
  const listed = receipt.issues.some((issue) => isRecord(issue) && issue.severity === "error");
  if (!listed && (receipt.passed === false || errors > 0)) {
    findings.unshift(auditFinding(asset, "blocker", "export-audit-failed",
      "The export audit failed, but its receipt lists no error. Export and audit the file again."));
  }
  const incomplete = receipt.complete === false;
  if (incomplete) {
    findings.push(auditFinding(asset, "warning", "export-audit-incomplete", "The export audit did not cover the whole file."));
  }
  return { findings, incomplete };
}
