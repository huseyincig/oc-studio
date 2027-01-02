/** Native OpenCode V2 `oc_qa_proof` tool: deterministic visual evidence, never a verdict. */
import { resolveSessionWorkspaceRoot } from "../session-workspace.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import { isRecord } from "./qa-report.js";
import { assertQaCaller } from "./qa-tool.js";
import type { QaToolDeps } from "./qa-tool.js";
import { runQaProof } from "./proof-runner.js";
import { PROOF_MODES, SAFE_ZONE_PRESETS } from "./proof-types.js";
import type { ProofMode, ProofRequest } from "./proof-types.js";

export const OC_QA_PROOF_TOOL_NAME = "oc_qa_proof";
const MAX_FILES = 16;
const MAX_CROPS = 12;
const MAX_REGIONS = 24;
const MAX_CONTENT_METRICS = 4000;
const DELIVERABLE = /^[\p{L}\p{N}][\p{L}\p{N}._ -]{0,63}$/u;

const string = { type: "string" };
const integer = (minimum: number) => ({ type: "integer", minimum });
const margin = { type: "number", minimum: 0 };
const object = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> =>
  ({ type: "object", additionalProperties: false, required, properties });
const box = { x: integer(0), y: integer(0), width: integer(1), height: integer(1), label: { type: "string", maxLength: 40 } };
const BOX_REQUIRED = ["x", "y", "width", "height"];

export const OC_QA_PROOF_INPUT_SCHEMA = object({
  mode: {
    type: "string", enum: [...PROOF_MODES],
    description:
      "contact_sheet: up to 16 files in swipe order. compare_sheet: referencePath + candidatePath. detail_crops: crops. " +
      "svg_audit: one .svg. safe_zone_overlay: preset or margins. alpha_matte: cutout edges. value_proof: grayscale " +
      "hierarchy. region_contrast: regions. print_meta: PNG/JPEG/PDF metadata. All but svg_audit and print_meta take " +
      "still images only (extract video frames first).",
  },
  deliverable: { ...string, description: "Deliverable name; evidence goes to qa/<deliverable>/proofs/ in the project." },
  projectDir: { ...string, description: "projects/<slug> folder, only needed when inputs span several projects." },
  files: {
    type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: MAX_FILES,
    description:
      "Workspace files. Every mode except compare_sheet; only contact_sheet takes more than one. Image modes need " +
      "still images, not video or SVG.",
  },
  referencePath: string,
  candidatePath: string,
  crops: {
    type: "array", minItems: 1, maxItems: MAX_CROPS,
    description: "Each zoomed crop is at most 4 MP (zoom 2: source crop at most 1 MP).",
    items: object({ ...box, zoom: { type: "number", minimum: 1, maximum: 2, description: "Default 2 (200%)." } }, BOX_REQUIRED),
  },
  regions: { type: "array", minItems: 1, maxItems: MAX_REGIONS, items: object(box, BOX_REQUIRED) },
  preset: { type: "string", enum: [...SAFE_ZONE_PRESETS] },
  margins: {
    ...object({ top: margin, right: margin, bottom: margin, left: margin }),
    description: "Instead of preset: below 1 is a fraction of the side, otherwise pixels.",
  },
  feedStrip: { type: "boolean", description: "contact_sheet: add a 240px feed-thumbnail strip." },
}, ["mode", "deliverable"]);

export const OC_QA_PROOF_OUTPUT_SCHEMA = object({
  mode: string,
  deliverable: string,
  outputDir: string,
  image: string,
  manifest: string,
  sources: {
    type: "array",
    items: object({ path: string, sha256: string, width: integer(1), height: integer(1) }, ["path", "sha256"]),
  },
  metrics: { type: "object" },
  notes: { type: "array", items: string },
}, ["mode", "deliverable", "outputDir", "manifest", "sources", "metrics", "notes"]);

const invalid = (message: string): never => {
  throw new Error(`oc_qa_proof ${message}`);
};

/** The parameters each mode takes beside `mode`, `deliverable` and `projectDir`. */
const PARAMETERS: Record<ProofMode, readonly string[]> = {
  contact_sheet: ["files", "feedStrip"],
  compare_sheet: ["referencePath", "candidatePath"],
  detail_crops: ["files", "crops"],
  svg_audit: ["files"],
  safe_zone_overlay: ["files", "preset", "margins"],
  alpha_matte: ["files"],
  value_proof: ["files"],
  region_contrast: ["files", "regions"],
  print_meta: ["files"],
};

const isPath = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";
const isWhole = (value: unknown, minimum: number): boolean => Number.isInteger(value) && (value as number) >= minimum;

function checkBoxes(value: unknown, name: "crops" | "regions", max: number): void {
  if (!Array.isArray(value) || value.length < 1 || value.length > max) invalid(`requires ${name}: 1 to ${max} rectangles.`);
  const allowed = [...BOX_REQUIRED, "label", ...(name === "crops" ? ["zoom"] : [])];
  for (const entry of value as unknown[]) {
    if (!isRecord(entry) || Object.keys(entry).some((key) => !allowed.includes(key))) return invalid(`${name} has an unknown field.`);
    const { x, y, width, height, label, zoom } = entry;
    if (!isWhole(x, 0) || !isWhole(y, 0) || !isWhole(width, 1) || !isWhole(height, 1)) {
      invalid(`${name} needs whole-pixel x, y, width and height.`);
    }
    if (label !== undefined && (typeof label !== "string" || label.length > 40)) invalid(`${name} label must be up to 40 characters.`);
    if (zoom !== undefined && !(typeof zoom === "number" && zoom >= 1 && zoom <= 2)) invalid("crops zoom must be between 1 and 2.");
  }
}

function parseInput(input: unknown): ProofRequest {
  if (!isRecord(input)) return invalid("input must be an object.");
  const mode = input.mode as ProofMode;
  if (!PROOF_MODES.includes(mode)) return invalid(`mode must be one of ${PROOF_MODES.join(", ")}.`);
  const allowed = ["mode", "deliverable", "projectDir", ...PARAMETERS[mode]];
  const unknown = Object.keys(input).find((key) => !allowed.includes(key));
  const hint = mode === "region_contrast" && unknown === "crops"
    ? ' Use "regions" instead of "crops" for region_contrast.' : "";
  if (unknown) invalid(`${mode} does not accept "${unknown}".${hint}`);
  const { deliverable, projectDir, files, preset, margins, feedStrip } = input;
  if (typeof deliverable !== "string" || !DELIVERABLE.test(deliverable)) invalid("deliverable must be a single folder name.");
  if (projectDir !== undefined && !isPath(projectDir)) invalid("projectDir must be a path.");
  if (mode === "compare_sheet") {
    if (!isPath(input.referencePath) || !isPath(input.candidatePath)) invalid("requires referencePath and candidatePath.");
  } else {
    const max = mode === "contact_sheet" ? MAX_FILES : 1;
    if (!Array.isArray(files) || files.length < 1 || files.length > max || !files.every(isPath)) {
      invalid(`${mode} requires files: ${max === 1 ? "exactly one path" : `1 to ${max} paths`}.`);
    }
  }
  if (mode === "detail_crops") checkBoxes(input.crops, "crops", MAX_CROPS);
  if (mode === "region_contrast") checkBoxes(input.regions, "regions", MAX_REGIONS);
  if (mode === "safe_zone_overlay") {
    if ((preset === undefined) === (margins === undefined)) invalid("safe_zone_overlay takes either preset or margins.");
    if (preset !== undefined && !SAFE_ZONE_PRESETS.includes(preset as never)) invalid("preset is not supported.");
    const sides = ["top", "right", "bottom", "left"];
    if (margins !== undefined && !(isRecord(margins) && Object.entries(margins).every(([key, value]) =>
      sides.includes(key) && typeof value === "number" && Number.isFinite(value) && value >= 0))) {
      invalid("margins takes non-negative top, right, bottom and left.");
    }
  }
  if (feedStrip !== undefined && typeof feedStrip !== "boolean") invalid("feedStrip must be true or false.");
  return input as unknown as ProofRequest;
}

export function registerQaProofTool(editor: unknown, deps: Omit<QaToolDeps, "getConfig">): void {
  (editor as { add(tool: Record<string, unknown>): void }).add({
    name: OC_QA_PROOF_TOOL_NAME,
    description:
      "Make visual evidence for review from still files (contact/compare sheets, zoom crops, safe zones, alpha matte, " +
      "grayscale values, contrast, SVG and print metadata) under qa/<deliverable>/proofs/ with source SHA-256. " +
      "Read the returned image to judge it; this tool gives no verdict and does not change qa-report.json.",
    input: OC_QA_PROOF_INPUT_SCHEMA,
    output: OC_QA_PROOF_OUTPUT_SCHEMA,
    // Direct-only: Code Mode would bypass the context hook's role restriction.
    options: { codemode: false },
    execute: async (input: unknown, context?: { signal?: AbortSignal; sessionID?: string; agent?: string }) => {
      assertQaCaller(deps.config, String(context?.agent ?? "").trim(), OC_QA_PROOF_TOOL_NAME);
      const request = parseInput(input);
      const signal = context?.signal;
      signal?.throwIfAborted();
      const ctx = deps.ctx as SessionWorkspaceContextLike | undefined;
      const workspaceRoot = ctx && context?.sessionID
        ? await resolveSessionWorkspaceRoot(ctx, context.sessionID, deps.workspaceDir)
        : deps.workspaceDir;
      const output = await runQaProof(request, { ...deps.runner, workspaceRoot, ...(signal ? { signal } : {}) });
      const metrics = JSON.stringify(output.metrics);
      const content = [
        `Evidence only, not a verdict: ${request.mode}.`,
        ...(output.image ? [`Image to read: ${output.image}`] : []),
        `Manifest: ${output.manifest}`,
        `Metrics: ${metrics.length > MAX_CONTENT_METRICS ? `${metrics.slice(0, MAX_CONTENT_METRICS)}... (full in the manifest)` : metrics}`,
        ...output.notes.map((note) => `Note: ${note}`),
      ].join("\n");
      return { content, output };
    },
  });
}
