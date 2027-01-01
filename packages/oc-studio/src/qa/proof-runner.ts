/** Resolves proof inputs, hashes them and writes evidence under `qa/<deliverable>/proofs/`. */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { writeFileAtomicSync } from "../doctor/atomic-write.js";
import { runBounded } from "./qa-exec.js";
import { hashFile } from "./qa-hash.js";
import { inputArgs, mediaKindOf, parseProbe, probeArgs } from "./qa-media.js";
import { PROJECT_ROOT } from "./qa-report.js";
import { hostFinder, resolveTarget, workspaceTarget } from "./qa-runner.js";
import type { QaRunnerDeps, Target } from "./qa-runner.js";
import { readPrintMeta } from "./proof-meta.js";
import { regionContrast, valueProof } from "./proof-metrics.js";
import { MAX_PIXELS, MAX_SIDE, decodePng, encodePng } from "./proof-png.js";
import type { Raster } from "./proof-png.js";
import { alphaMatte, compareSheet, contactSheet, detailCrops, safeZoneOverlay } from "./proof-sheets.js";
import type { Sheet } from "./proof-sheets.js";
import { auditSvg } from "./proof-svg.js";
import type { ProofRequest, ProofResult, ProofSource } from "./proof-types.js";

const MAX_SOURCE_BYTES = 256 * 1024 * 1024;
const LIMITS = { timeoutMs: 60_000, maxBytes: 1024 * 1024 };
const COLOR_NOTE = "Pixel values are read as stored; embedded colour profiles are not applied.";

export type ProofDeps = Pick<QaRunnerDeps, "workspaceRoot" | "signal" | "exec" | "find" | "host">;

const fail = (message: string): never => {
  throw new Error(`oc_qa_proof ${message}`);
};

const inputsOf = (request: ProofRequest): string[] =>
  request.mode === "compare_sheet" ? [request.referencePath!, request.candidatePath!] : request.files!;

function checkType(target: Target, mode: ProofRequest["mode"]): void {
  if (mode === "svg_audit") {
    if (!/\.svg$/i.test(target.path)) fail(`svg_audit needs an .svg file: ${target.path}`);
  } else if (mode === "print_meta") {
    if (!/\.(png|jpe?g|pdf)$/i.test(target.path)) fail(`print_meta reads PNG, JPEG and PDF only: ${target.path}`);
  } else if (mediaKindOf(target.path) !== "image") {
    fail(`${mode} needs a still image (PNG/JPEG/WebP — export SVG/layered masters or extract video frame PNGs `
      + `first via FFmpeg or hyperframes measure): ${target.path}`);
  }
}

/** `qa/<deliverable>/proofs` below the one project the inputs belong to, else at the workspace top. */
function outputDirOf(request: ProofRequest, targets: Target[], workspaceRoot: string): string {
  let project: string;
  if (request.projectDir !== undefined) {
    project = `${workspaceTarget(workspaceRoot, request.projectDir).path}/`;
    if (PROJECT_ROOT.exec(project)?.[0] !== project) fail("projectDir must be a projects/<slug> folder.");
  } else {
    const found = [...new Set(targets.flatMap((target) => PROJECT_ROOT.exec(target.path)?.[0] ?? []))];
    if (found.length > 1) fail("inputs span several projects; pass projectDir to say where the evidence belongs.");
    project = found[0] ?? "";
  }
  return `${project}qa/${request.deliverable}/proofs`;
}

/** Creates the folder one level at a time, never following a symlink. */
function ensureDir(workspaceRoot: string, dir: string): string {
  let current = resolve(workspaceRoot);
  for (const segment of dir.split("/")) {
    current = join(current, segment);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) mkdirSync(current);
    else if (stat.isSymbolicLink()) fail(`will not write through a symlink: ${dir}`);
    else if (!stat.isDirectory()) fail(`output folder is blocked by a file: ${dir}`);
  }
  return current;
}

function write(folder: string, name: string, content: Buffer | string): void {
  const path = join(folder, name);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) fail(`will not replace a symlink or folder: ${name}`);
  writeFileAtomicSync(path, content);
}

/** PNG is read directly; every other still goes through FFmpeg into a temporary PNG. */
async function loadRaster(target: Target, deps: ProofDeps): Promise<Raster> {
  if (/\.png$/i.test(target.path)) {
    const direct = decodePng(readFileSync(target.absPath));
    if (direct) return direct;
  }
  const find = deps.find ?? hostFinder(deps);
  const exec = deps.exec ?? runBounded;
  const run = async (tool: "ffprobe" | "ffmpeg", args: string[]): Promise<string> => {
    const binary = await find(tool);
    if (!binary) return fail(`needs ${tool} to read ${target.path}; it is not available.`);
    const result = await exec(binary, args, { ...LIMITS, ...(deps.signal ? { signal: deps.signal } : {}) });
    deps.signal?.throwIfAborted();
    if (!result.ok || result.truncated) return fail(`could not decode ${target.path}.`);
    return result.stdout;
  };
  // image2 expands % anywhere in a path, including directory names.
  const realPath = realpathSync(target.absPath);
  if (realPath.includes("%")) return fail(`does not accept paths containing %: ${target.path}`);
  const info = parseProbe(await run("ffprobe", probeArgs(realPath)));
  if (!info?.width || !info.height) return fail(`could not decode ${target.path}.`);
  if (info.width > MAX_SIDE || info.height > MAX_SIDE) {
    return fail(`will not decode images with a side above ${MAX_SIDE} px: ${target.path}`);
  }
  if (info.width * info.height > MAX_PIXELS) return fail(`will not decode images above 64 MP: ${target.path}`);
  const scratch = mkdtempSync(join(tmpdir(), "oc-proof-"));
  try {
    if (realpathSync(scratch).includes("%")) return fail("cannot use a temporary folder whose path contains %.");
    const out = join(scratch, "frame.png");
    await run("ffmpeg", [
      "-hide_banner", "-nostdin", "-v", "error", ...inputArgs(realPath),
      "-frames:v", "1", "-pix_fmt", "rgba", "-c:v", "png", "-f", "image2", "-update", "1", out,
    ]);
    const decoded = lstatSync(out, { throwIfNoEntry: false }) && decodePng(readFileSync(out));
    return decoded || fail(`could not decode ${target.path}.`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

type Outcome = Omit<Sheet, "image"> & { image?: Raster };

async function prove(
  request: ProofRequest, targets: Target[], sources: ProofSource[], deps: ProofDeps,
): Promise<Outcome> {
  const load = async (index: number): Promise<Raster> => {
    deps.signal?.throwIfAborted();
    const raster = await loadRaster(targets[index]!, deps);
    Object.assign(sources[index]!, { width: raster.width, height: raster.height });
    return raster;
  };
  const first = targets[0]!;
  switch (request.mode) {
    case "svg_audit":
      return auditSvg(first.absPath, deps.workspaceRoot);
    case "print_meta": {
      const meta = readPrintMeta(readFileSync(first.absPath)) ?? fail(`found no PNG, JPEG or PDF data in ${first.path}.`);
      return {
        metrics: { ...meta },
        notes: ["Read from file metadata only; encrypted or unusual PDF structures may hide pages, boxes or fonts."],
      };
    }
    case "contact_sheet":
      return contactSheet(targets.length, load, request.feedStrip === true);
    case "compare_sheet":
      return compareSheet(await load(0), await load(1));
    case "detail_crops":
      return detailCrops(await load(0), request.crops!);
    case "safe_zone_overlay":
      return safeZoneOverlay(await load(0), request.preset, request.margins);
    case "alpha_matte":
      return alphaMatte(await load(0));
    case "value_proof":
      return valueProof(await load(0));
    case "region_contrast":
      return { metrics: regionContrast(await load(0), request.regions!), notes: [] };
  }
}

export async function runQaProof(request: ProofRequest, deps: ProofDeps): Promise<ProofResult> {
  const targets = inputsOf(request).map((name) => resolveTarget(deps.workspaceRoot, name));
  const outputDir = outputDirOf(request, targets, deps.workspaceRoot);
  const hashes: string[] = [];
  for (const target of targets) {
    checkType(target, request.mode);
    if (!lstatSync(target.absPath, { throwIfNoEntry: false })?.isFile()) fail(`cannot read ${target.path}.`);
    hashes.push((await hashFile(target.absPath, deps.signal, MAX_SOURCE_BYTES)).sha256);
  }
  ensureDir(deps.workspaceRoot, outputDir);
  const sources: ProofSource[] = targets.map((target, index) => ({ path: target.path, sha256: hashes[index]! }));
  const outcome = await prove(request, targets, sources, deps);
  for (const [index, target] of targets.entries()) {
    const { sha256 } = await hashFile(target.absPath, deps.signal, MAX_SOURCE_BYTES);
    if (sha256 !== hashes[index]) fail(`source changed while it was read: ${target.path}`);
  }
  deps.signal?.throwIfAborted();

  const { mode, deliverable, projectDir: _projectDir, files: _files, referencePath: _r, candidatePath: _c, ...options } = request;
  const id = createHash("sha256").update(JSON.stringify([mode, options, sources])).digest("hex").slice(0, 12);
  const notes = mode === "svg_audit" || mode === "print_meta" ? outcome.notes : [...outcome.notes, COLOR_NOTE];
  const image = outcome.image ? `${mode}-${id}.png` : undefined;
  const manifest = `${mode}-${id}.json`;
  const evidence = {
    mode, deliverable, ...(image ? { image: `${outputDir}/${image}` } : {}), sources, metrics: outcome.metrics, notes,
  };
  // Checked again: decoding takes long enough for the folder to be replaced.
  const folder = ensureDir(deps.workspaceRoot, outputDir);
  if (image) write(folder, image, encodePng(outcome.image!));
  write(folder, manifest, `${JSON.stringify({ tool: "oc_qa_proof", ...evidence, options }, null, 2)}\n`);
  return { ...evidence, outputDir, manifest: `${outputDir}/${manifest}` };
}
