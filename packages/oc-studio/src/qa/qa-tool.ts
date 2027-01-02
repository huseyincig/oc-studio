/** Native OpenCode V2 `oc_qa_check` tool: technical media QA with SHA-256 proofs. */
import { isChannelSegment, projectPrefixLength } from "../asset-priority.js";
import type { OcStudioConfig } from "../config.js";
import { referencesInScope, usableReferences } from "../delegation-references.js";
import { resolveRootSessionId, resolveSessionWorkspaceRoot } from "../session-workspace.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import { PROJECT_ROOT, isRecord, resolveQaReportPath, writeQaReport } from "./qa-report.js";
import { runQaCheck, workspaceTarget } from "./qa-runner.js";
import type { QaRunnerDeps } from "./qa-runner.js";
import { seedHashCache } from "./qa-status.js";
import type { QaCheckInput, QaExpect } from "./qa-types.js";

export const OC_QA_CHECK_TOOL_NAME = "oc_qa_check";
const MAX_FILES = 16;
const MAX_CONTENT_FINDINGS = 20;
const INPUT_AREAS: ReadonlySet<string> = new Set(["sources", "assets", "brand"]);
const MISPLACED_REPORT_WARNING =
  "reportPath points inside sources/assets/brand; campaign QA reports belong under qa/<deliverable>/qa-report.json";

const string = { type: "string" };
const number = { type: "number" };
const boolean = { type: "boolean" };
const object = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> =>
  ({ type: "object", additionalProperties: false, required, properties });

export const OC_QA_CHECK_INPUT_SCHEMA = object({
  files: {
    type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: MAX_FILES,
    description: "Workspace files to check.",
  },
  reportPath: {
    ...string,
    description:
      "qa-report.json to update, under the assigned campaign's qa/ folder: projects/<slug>/qa/<deliverable>/qa-report.json. " +
      "Nested client workspace: <client>/projects/<slug>/qa/<deliverable>/qa-report.json. " +
      "Flat legacy workspace: qa/<deliverable>/qa-report.json. " +
      "Never inside sources/, assets/ or brand/, even when the checked files are there. " +
      "Default: projects/<slug>/qa/qa-report.json.",
  },
  expect: {
    ...object({
      width: { type: "integer", minimum: 1 }, height: { type: "integer", minimum: 1 },
      minDurationSec: { type: "number", minimum: 0 }, maxDurationSec: { type: "number", minimum: 0 },
      audio: boolean,
      fps: { type: "number", exclusiveMinimum: 0 },
      codec: { type: "string", minLength: 1 },
      pixFmt: { type: "string", minLength: 1 },
      alpha: { ...boolean, description: "Images only: require or forbid non-opaque pixels. Omit for standard video." },
      dpi: { type: "number", exclusiveMinimum: 0, description: "PNG/JPEG images only: minimum stored DPI. Omit for video." },
      colorProfile: { type: "string", minLength: 1, description: "PNG/JPEG: embedded profile name contains this." },
    }),
    description: "Delivery requirements; a mismatch is a blocker.",
  },
}, ["files"]);

export const OC_QA_CHECK_OUTPUT_SCHEMA = object({
  status: { type: "string", enum: ["pass", "fail", "incomplete"] },
  reportPath: string,
  files: {
    type: "array",
    items: object({
      path: string, kind: { type: "string", enum: ["video", "audio", "image", "other"] }, missing: boolean,
      status: { type: "string", enum: ["pass", "fail", "incomplete"] },
      sha256: string, sizeBytes: number, width: number, height: number, durationSec: number,
      hasVideo: boolean, hasAudio: boolean, fps: number, codec: string, pixFmt: string, hasAlpha: boolean,
    }, ["path", "kind"]),
  },
  findings: {
    type: "array",
    items: object({
      source: string, severity: { type: "string", enum: ["blocker", "warning"] }, code: string,
      message: string, asset: string, location: string,
    }, ["source", "severity", "code", "message", "asset"]),
  },
  demotedVerdict: boolean,
  warnings: { type: "array", items: string },
}, ["status", "reportPath", "files", "findings", "demotedVerdict"]);

export interface QaToolDeps {
  workspaceDir: string;
  ctx: unknown;
  config: OcStudioConfig;
  /** Current config, for settings read on every call. */
  getConfig?: () => OcStudioConfig;
  runner?: Pick<QaRunnerDeps, "exec" | "find">;
  /** Reference images tracked for a session; recorded in the report's `references[]`. */
  getSessionReferences?: (sessionID: string) => string[];
}

interface QaToolContext { signal?: AbortSignal; sessionID?: string; agent?: string; }

const invalid = (message: string): never => {
  throw new Error(`oc_qa_check ${message}`);
};

const isSize = (entry: unknown): boolean => Number.isInteger(entry) && (entry as number) > 0;
const isDuration = (entry: unknown): boolean => typeof entry === "number" && Number.isFinite(entry) && entry >= 0;
const isFlag = (entry: unknown): boolean => typeof entry === "boolean";
const isName = (entry: unknown): boolean => typeof entry === "string" && entry.trim() !== "";

const EXPECT_CHECKS: Record<keyof QaExpect, (entry: unknown) => boolean> = {
  width: isSize, height: isSize, minDurationSec: isDuration, maxDurationSec: isDuration, audio: isFlag,
  fps: (entry) => isDuration(entry) && entry !== 0, codec: isName, pixFmt: isName, alpha: isFlag,
  dpi: (entry) => isDuration(entry) && entry !== 0, colorProfile: isName,
};

function parseExpect(value: unknown): QaExpect {
  if (!isRecord(value)) return invalid("expect must be an object.");
  for (const [key, entry] of Object.entries(value)) {
    const valid = Object.hasOwn(EXPECT_CHECKS, key) && EXPECT_CHECKS[key as keyof QaExpect](entry);
    if (!valid) invalid(`expect.${key} is not a supported value.`);
  }
  return value as QaExpect;
}

function parseInput(input: unknown): QaCheckInput {
  if (!isRecord(input)) return invalid("input must be an object.");
  const unknown = Object.keys(input).find((key) => !["files", "reportPath", "expect"].includes(key));
  if (unknown) invalid(`does not accept "${unknown}".`);
  const { files, reportPath, expect } = input;
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES
    || !files.every((file) => typeof file === "string" && file.trim())) {
    return invalid(`requires files: 1 to ${MAX_FILES} paths.`);
  }
  if (reportPath !== undefined && (typeof reportPath !== "string" || !reportPath.trim())) invalid("reportPath must be a path.");
  return {
    files: files as string[],
    ...(reportPath !== undefined ? { reportPath: reportPath as string } : {}),
    ...(expect !== undefined ? { expect: parseExpect(expect) } : {}),
  };
}

/** Whether a workspace-relative report path lies in a workspace, client or project input folder. */
function isInInputArea(reportPath: string): boolean {
  const segments = reportPath.split("/").slice(0, -1);
  const prefix = projectPrefixLength(segments);
  const [first = "", second = ""] = segments.slice(prefix).map((part) => part.toLowerCase());
  if (INPUT_AREAS.has(first)) return true;
  // A client folder outside any project; a flat `qa/<deliverable>/` is not one.
  return prefix === 0 && first !== "qa" && isChannelSegment(first) && INPUT_AREAS.has(second);
}

/** Matches the context hook's visibility: the director, Brand Guardian, or a direct host call. */
export function assertQaCaller(config: OcStudioConfig, agent: string, toolName: string): void {
  const directorId = config.global.directorId?.trim() || "creative-director";
  if (!agent || agent === directorId || agent === "brand-guardian") return;
  throw new Error(`${toolName} is restricted to "${directorId}" and "brand-guardian" (got "${agent}").`);
}

export function registerQaTool(editor: unknown, deps: QaToolDeps): void {
  (editor as { add(tool: Record<string, unknown>): void }).add({
    name: OC_QA_CHECK_TOOL_NAME,
    description:
      "Run technical QA on finished workspace files (streams, black/frozen/silent ranges, expected size, duration, frame rate, codec, pixel format and transparency; PDF/SVG/KRA/XCF structure only) and record SHA-256 proofs in qa-report.json. It does not judge content or set pass/status.",
    input: OC_QA_CHECK_INPUT_SCHEMA,
    output: OC_QA_CHECK_OUTPUT_SCHEMA,
    // Direct-only: Code Mode would bypass the context hook's role restriction.
    options: { codemode: false },
    execute: async (input: unknown, context?: QaToolContext) => {
      assertQaCaller(deps.config, String(context?.agent ?? "").trim(), OC_QA_CHECK_TOOL_NAME);
      const request = parseInput(input);
      const signal = context?.signal;
      signal?.throwIfAborted();
      const ctx = deps.ctx as SessionWorkspaceContextLike | undefined;
      const workspaceRoot = ctx && context?.sessionID
        ? await resolveSessionWorkspaceRoot(ctx, context.sessionID, deps.workspaceDir)
        : deps.workspaceDir;
      // Settle the report path before the media work so a bad one fails fast.
      const reportPath = resolveQaReportPath(
        workspaceRoot, request.files.map((file) => workspaceTarget(workspaceRoot, file).path), request.reportPath,
      );
      // An explicit path is honoured; the anomaly is only surfaced.
      const warnings = request.reportPath !== undefined && isInInputArea(reportPath) ? [MISPLACED_REPORT_WARNING] : [];
      const totalTimeoutMs = (deps.getConfig?.() ?? deps.config).global.qa?.totalTimeoutMs;
      const result = await runQaCheck(request, {
        ...deps.runner, workspaceRoot, onProof: seedHashCache, ...(signal ? { signal } : {}),
        ...(totalTimeoutMs !== undefined ? { totalTimeoutMs } : {}),
      });
      signal?.throwIfAborted();
      let references: string[] = [];
      if (deps.getSessionReferences && context?.sessionID) {
        const own = context.sessionID;
        const rootSession = ctx ? await resolveRootSessionId(ctx, own) : own;
        const tracked = [rootSession, own].flatMap((id) => deps.getSessionReferences!(id));
        // The report's project decides; a report outside projects/ takes the checked files'.
        const reviewed = PROJECT_ROOT.test(reportPath) ? [reportPath] : [reportPath, ...result.files.map((file) => file.path)];
        references = referencesInScope(workspaceRoot, usableReferences(workspaceRoot, tracked), reviewed);
      }
      const { demotedVerdict, reportStatus } = await writeQaReport(
        workspaceRoot, reportPath, result, new Date().toISOString(), references,
      );
      const content = [
        `Technical QA: ${result.status}. ${result.files.length} file(s), report ${reportPath}.`,
        ...warnings.map((warning) => `Warning: ${warning}.`),
        ...(reportStatus !== result.status ? [`Report overall, including earlier checks: ${reportStatus}.`] : []),
        ...result.findings.slice(0, MAX_CONTENT_FINDINGS).map((entry) =>
          `- [${entry.severity}] ${entry.asset}: ${entry.message}${entry.location ? ` (${entry.location})` : ""}`),
        ...(result.findings.length > MAX_CONTENT_FINDINGS ? [`- +${result.findings.length - MAX_CONTENT_FINDINGS} more in the report.`] : []),
        ...(demotedVerdict ? ["The recorded verdict no longer applies; it moved to previousVerdict. Review again."] : []),
        `Technical status is not approval: the reviewer writes the final top-level \`status\` (pass, fail or incomplete) into ${reportPath}.`,
      ].join("\n");
      // Full spans live in the report; returning them would flood the model context.
      const findings = result.findings.map(({ spans: _spans, ...entry }) => entry);
      return { content, output: { ...result, findings, reportPath, demotedVerdict, ...(warnings.length > 0 ? { warnings } : {}) } };
    },
  });
}
