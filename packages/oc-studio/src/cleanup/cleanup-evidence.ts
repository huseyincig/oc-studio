/** Files named by QA reports, which cleanup never touches. */
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix } from "node:path";
import { parseProjectId } from "../asset-priority.js";
import { realpathOrUndefined } from "../path-containment.js";
import { entryBases, MAX_QA_REPORT_BYTES, QA_REPORT_NAME } from "../qa/qa-report.js";
import { lstatBig } from "./cleanup-paths.js";
import type { ProjectTarget } from "./cleanup-types.js";
import { walk } from "./cleanup-walk.js";
import type { Walked } from "./cleanup-walk.js";

export const normalizeEvidencePath = (path: string): string =>
  posix.normalize(path.replace(/\\/g, "/")).replace(/^(?:\.\/)+/, "").normalize("NFC").toLowerCase();

export interface Evidence {
  paths: Set<string>;
  files: Set<string>;
  problem?: string;
}

/** Every string a report holds, as a value or as a key, may name a file. */
function collectStrings(value: unknown, out: Set<string>): void {
  if (typeof value === "string") {
    if (value.length <= 1024) out.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      collectStrings(key, out);
      collectStrings(item, out);
    }
  }
}

const isAbsoluteEntry = (entry: string): boolean => /^(?:\/|\\\\|[a-z]:[\\/])/i.test(entry);

/** Resolves links through the longest part of the path that still exists. */
function canonicalOf(path: string): string {
  if (!isAbsolute(path)) return path;
  const real = realpathOrUndefined(path);
  if (real) return real;
  const parent = dirname(path);
  return parent === path ? path : join(canonicalOf(parent), basename(path));
}

/** Workspace-relative form of an absolute path; drive letters and case fold where the platform does. */
export function workspaceRelative(
  entry: string,
  workspaceRoot: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const slashed = (path: string): string => path.replace(/\\/g, "/").normalize("NFC");
  const fold = (path: string): string =>
    platform === "win32" || platform === "darwin" ? path.toLowerCase() : path;
  const target = slashed(canonicalOf(entry));
  const root = `${slashed(workspaceRoot).replace(/\/+$/, "")}/`;
  return fold(target).startsWith(fold(root)) ? target.slice(root.length) : undefined;
}

/** Workspace-relative QA reports in the project and in the flat `qa/` folders around it. */
function qaReports(project: ProjectTarget, inProject: Walked[]): { reports: Walked[]; problem?: string } {
  const isReport = (file: Walked): boolean => posix.basename(file.rel).toLowerCase() === QA_REPORT_NAME;
  const reports = inProject.filter(isReport).map((file) => ({ ...file, rel: `${project.relative}/${file.rel}` }));
  const linked = { reports, problem: "a link inside a qa folder could hide a report." };
  if (inProject.some((file) => file.link && /^qa(\/|$)/i.test(file.rel))) return linked;
  const channel = parseProjectId(project.projectId)?.channel;
  for (const parts of [["qa"], ...(channel ? [[channel, "qa"]] : [])]) {
    const path = join(project.workspaceRoot, ...parts);
    const stat = lstatBig(path);
    if (!stat) continue;
    if (!stat.isDirectory()) return { reports, problem: "a qa folder is not a real folder." };
    const found = walk(path, false);
    if (found.problem) return { reports, problem: found.problem };
    if (found.files.some((file) => file.link)) return linked;
    reports.push(...found.files.filter(isReport).map((file) => ({ ...file, rel: `${parts.join("/")}/${file.rel}` })));
  }
  return { reports };
}

/** Records the inode of an existing file; false when there is none at `path`. */
function addInode(files: Set<string>, path: string): boolean {
  try {
    const stat = statSync(path, { bigint: true });
    if (stat.isFile()) files.add(`${stat.dev}:${stat.ino}`);
    return true;
  } catch {
    // Not a file path; the normalized name still protects a case or spelling variant.
    return false;
  }
}

export function collectEvidence(project: ProjectTarget, inProject: Walked[]): Evidence {
  const evidence: Evidence = { paths: new Set(), files: new Set() };
  const { reports, problem } = qaReports(project, inProject);
  if (problem) return { ...evidence, problem };
  const ownFolder = `/${normalizeEvidencePath(project.relative)}/`;
  for (const report of reports) {
    const named = new Set<string>([report.rel]);
    try {
      const path = join(project.workspaceRoot, report.rel);
      const stat = lstatBig(path);
      if (report.link || !stat?.isFile() || stat.size > BigInt(MAX_QA_REPORT_BYTES)) throw new Error("unreadable");
      const parsed: unknown = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
      collectStrings(parsed, named);
    } catch {
      return { ...evidence, problem: `QA report ${report.rel} is unreadable, oversized or corrupt.` };
    }
    for (const entry of named) {
      if (isAbsoluteEntry(entry)) {
        const exists = addInode(evidence.files, entry);
        const relative = workspaceRelative(entry, project.workspaceRoot);
        if (relative !== undefined) evidence.paths.add(normalizeEvidencePath(relative));
        else if (!exists && normalizeEvidencePath(entry).includes(ownFolder)) {
          return { ...evidence, problem: `QA report ${report.rel} names an absolute path that cannot be resolved.` };
        }
        continue;
      }
      for (const base of entryBases(report.rel)) {
        const candidate = base + entry.replace(/\\/g, "/");
        evidence.paths.add(normalizeEvidencePath(candidate));
        addInode(evidence.files, join(project.workspaceRoot, candidate));
      }
    }
  }
  return evidence;
}
