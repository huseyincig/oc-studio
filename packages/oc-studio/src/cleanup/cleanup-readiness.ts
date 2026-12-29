/** Has the campaign delivered anything? Until it has, its scratch may still be needed. */
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { isRecord, MAX_QA_REPORT_BYTES, QA_REPORT_NAME } from "../qa/qa-report.js";
import { lstatBig, realDirectory } from "./cleanup-paths.js";
import type { ProjectTarget } from "./cleanup-types.js";
import { walk } from "./cleanup-walk.js";

function filesUnder(project: ProjectTarget, folder: string): string[] {
  const directory = realDirectory(project.root, [folder]);
  if (!directory) return [];
  return walk(directory, false).files.filter((file) => !file.link).map((file) => join(directory, ...file.rel.split("/")));
}

function passes(path: string): boolean {
  try {
    const stat = lstatBig(path);
    if (!stat?.isFile() || stat.size > BigInt(MAX_QA_REPORT_BYTES)) return false;
    const report: unknown = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    if (!isRecord(report)) return false;
    const verdicts = [report.status, report.verdict, report.pass, report.ok].filter((value) => value !== undefined);
    return verdicts.some((value) => value === "pass" || value === true)
      && !verdicts.some((value) => value === "fail" || value === "incomplete" || value === false);
  } catch {
    return false;
  }
}

/** A deliverable file (placeholders aside) or a passing QA report. */
export function campaignDelivered(project: ProjectTarget): boolean {
  return filesUnder(project, "deliverables").some((path) => !posix.basename(path.replace(/\\/g, "/")).startsWith("."))
    || filesUnder(project, "qa").some((path) => path.toLowerCase().endsWith(QA_REPORT_NAME) && passes(path));
}
