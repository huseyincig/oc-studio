/** Audit receipts for exported deliverables, keyed by the SHA-256 of the final file bytes. */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AuditReport, ExportFormat } from "./types.js";
import { resolveSafeOutputPath } from "./workspace-paths.js";

const RECEIPT_FORMATS = new Set<ExportFormat>(["png", "pdf", "svg", "plain-svg"]);
const MAX_RECEIPTS = 200, MAX_ISSUES = 64, MAX_MESSAGE = 300, MAX_ID = 120;
const SEVERITY_RANK = { error: 0, warning: 1, info: 2 };
export type GeometrySource = "inkscape" | "estimated";
export type AuditScope = "full" | "partial";
export interface ExportAudit { report: AuditReport; geometrySource: GeometrySource; scope: AuditScope; }
export interface AuditSummary { passed: boolean; errors: number; warnings: number; blockingCodes: string[]; complete: boolean; geometrySource: GeometrySource; scope: AuditScope; }

export function summarizeAudits(audits: ExportAudit[]): AuditSummary {
  const reports = audits.map((audit) => audit.report), issues = reports.flatMap((report) => report.issues);
  return {
    passed: reports.every((report) => report.passed),
    errors: reports.reduce((sum, report) => sum + report.summary.errors, 0),
    warnings: reports.reduce((sum, report) => sum + report.summary.warnings, 0),
    blockingCodes: [...new Set(issues.filter((issue) => issue.severity === "error").map((issue) => issue.code))],
    complete: reports.every((report) => report.complete),
    geometrySource: audits.every((audit) => audit.geometrySource === "inkscape") ? "inkscape" : "estimated",
    scope: audits.every((audit) => audit.scope === "full") ? "full" : "partial",
  };
}
function pruneReceipts(directory: string, current: string): void {
  const items = readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".json") && entry.name !== current).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    try { return [{ full, mtime: statSync(full).mtimeMs }]; } catch { return []; }
  });
  items.sort((a, b) => b.mtime - a.mtime);
  for (const item of items.slice(MAX_RECEIPTS - 1)) { try { unlinkSync(item.full); } catch { /* best effort retention cleanup */ } }
}
export interface ReceiptOptions extends ExportAudit { workspaceRoot: string; sessionsDir: string; filePath: string; format: ExportFormat; }
/** Write the receipt atomically. Never throws: a failure is returned as a warning so the export still stands. */
export function writeExportAuditReceipt(options: ReceiptOptions): string | undefined {
  const { workspaceRoot, sessionsDir, filePath, format, report, geometrySource, scope } = options;
  if (!RECEIPT_FORMATS.has(format)) return undefined;
  let tempPath: string | undefined;
  try {
    const sha256 = createHash("sha256").update(readFileSync(filePath)).digest("hex"), name = `${sha256}.json`;
    const target = resolveSafeOutputPath(workspaceRoot, sessionsDir, path.join(".oc-inkscape", "export-audits", name), { overwrite: true }).absolutePath;
    const directory = path.dirname(target);
    mkdirSync(directory, { recursive: true });
    const stored = [...report.issues].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]).slice(0, MAX_ISSUES);
    const receipt = {
      schemaVersion: 1, tool: "oc-inkscape", sha256,
      outputPath: path.relative(realpathSync(workspaceRoot), realpathSync(filePath)).split(path.sep).join("/"),
      format, passed: report.passed, complete: report.complete, geometrySource, scope,
      summary: { errors: report.summary.errors, warnings: report.summary.warnings, infos: report.summary.info },
      issues: stored.map(({ code, severity, message, elementId }) => ({ code, severity, message: message.slice(0, MAX_MESSAGE), ...(elementId ? { elementId: elementId.slice(0, MAX_ID) } : {}) })),
      omittedCount: report.issues.length - stored.length,
      createdAt: new Date().toISOString(),
    };
    tempPath = path.join(directory, `.${name}.${randomBytes(8).toString("hex")}.tmp`);
    writeFileSync(tempPath, `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(tempPath, target);
    tempPath = undefined;
    pruneReceipts(directory, name);
    return undefined;
  } catch (error) {
    if (tempPath) { try { unlinkSync(tempPath); } catch { /* never created */ } }
    const message = `Export audit receipt was not written: ${error instanceof Error ? error.message : String(error)}`;
    console.error(`[oc-inkscape] ${message}`);
    return message;
  }
}
