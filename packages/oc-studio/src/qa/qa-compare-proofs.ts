/** The `compare_sheet` proofs a QA report records: what counts, and what a revision retires. */
import { lstatSync, readFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, extname } from "node:path";
import { resolveWorkspacePath } from "../path-containment.js";

const MAX_PREVIOUS_PROOFS = 16;
const MIN_REASON_LENGTH = 8;
const MIN_REASON_WORDS = 2;
const MAX_MANIFEST_BYTES = 256 * 1024;
const PROOF_KEYS = ["proofs", "evidence"] as const;
const SHEET_FILE = /(?:^|\/)compare_sheet-([0-9a-f]+)\.(?:png|json)$/i;

/** References whose exact look the deliverable must keep: client, brand and product assets. */
const FIDELITY_FOLDER = /(?:^|\/)assets\/(?:logos|products)\//i;
/** `brand/` also holds mood boards and guideline PDFs, which are not there to be copied. */
const BRAND_FOLDER = /(?:^|\/)brand\//i;
const MOOD_NAME = /(?<!\p{L})(?:mood(?:[\s_-]?board)?s?|inspo|inspiration|ruh[\s_-]?hali)(?!\p{L})/iu;
const FIDELITY_NAME = /(?:^|[^\p{L}])(?:products?|logos?|master|brand[\s_-]?sheet)(?![\p{L}])/iu;
const VISUAL_ASSET = /\.(?:png|jpe?g|webp|gif|avif|tiff?|svg|pdf|psd|ai|eps|kra|xcf|mp4|mov|webm)$/i;

/** A `not_applicable` reason has to name what the reference was for instead. */
const SCOPE_TERMS = new RegExp(
  "(?<![\\p{L}])(?:(?:mood(?:[\\s-]?board)?|tone|palette|colou?rs?|typograph(?:y|ic)|fonts?|atmosphere|lighting"
  + "|audio|music|voice(?:[\\s-]?over)?|sound|copywriting|copy[\\s-](?:only|brief)|text[\\s-]only|non[\\s-]visual"
  + "|script|captions?|wording|inspiration|pacing|rhythm|composition|framing|competitors?)(?![\\p{L}])"
  + "|ruh hali|tonu?(?![\\p{L}])|renk|palet|tipografi|atmosfer|ses(?![\\p{L}])|müzik|metin"
  + "|ilham|ritim|tempo(?:su)?(?![\\p{L}])|kompozisyon|rakip)",
  "iu",
);

export interface ReferenceReview {
  /** A current compare sheet is recorded and, given a workspace, verified on disk. */
  proof: boolean;
  /** The reviewer gave a reason that can excuse these references from comparison. */
  reason: boolean;
}

export interface ReferenceReviewOptions {
  /** Sheets are verified on disk only when this is set. */
  workspaceRoot?: string;
  /** Folders report entries may be relative to. */
  bases?: string[];
  /** A sheet must show one of these; empty means no deliverable is known. */
  deliverables?: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value ? [value] : []);

const posix = (path: string): string => path.trim().replace(/\\/g, "/");

const namesOf = (entry: unknown): string[] =>
  (isRecord(entry) ? [entry.image, entry.manifest, entry.path] : [entry])
    .filter((name): name is string => typeof name === "string")
    .map(posix);

/** Ids of the evidence files an entry names; a bare mode name is a claim, not a proof. */
const sheetIds = (entry: unknown): string[] =>
  namesOf(entry).flatMap((name) => SHEET_FILE.exec(name)?.[1]?.toLowerCase() ?? []);

const statOf = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

/** Every contained location a report entry may mean. */
const locations = (root: string, path: string, bases: string[]): string[] =>
  bases.flatMap((base) => resolveWorkspacePath(root, base + posix(path)) ?? []);

/** The deliverable slug stands in for files a sheet cannot hold, such as a video shown as one frame. */
function namesDeliverable(slug: unknown, path: string): boolean {
  if (typeof slug !== "string") return false;
  const file = basename(path);
  return [path, file, file.slice(0, file.length - extname(file).length)]
    .some((name) => name.toLowerCase() === slug.trim().toLowerCase());
}

/** Whether a sheet manifest compares a tracked reference with one of the deliverables. */
function manifestMatches(
  manifest: unknown, root: string, references: string[], options: Required<ReferenceReviewOptions>,
): boolean {
  if (!isRecord(manifest) || manifest.tool !== "oc_qa_proof" || manifest.mode !== "compare_sheet") return false;
  if (!Array.isArray(manifest.sources) || manifest.sources.length < 2) return false;
  const known = new Set(references.flatMap((path) => locations(root, path, options.bases)));
  const sources = manifest.sources.map((source) =>
    isRecord(source) && typeof source.path === "string" ? resolveWorkspacePath(root, posix(source.path)) : undefined);
  const candidates = sources.filter((source): source is string => source !== undefined && !known.has(source));
  if (!sources.some((source) => source !== undefined && known.has(source)) || candidates.length === 0) return false;
  return options.deliverables.length === 0 || options.deliverables.some((path) =>
    namesDeliverable(manifest.deliverable, path)
    || locations(root, path, options.bases).some((location) => candidates.includes(location)));
}

/** Contained, regular (never a symlink) and non-empty. */
function usableFile(root: string, path: string, maxBytes = Infinity): boolean {
  if (resolveWorkspacePath(root, path) === undefined) return false;
  const stat = statOf(path);
  return !!stat?.isFile() && stat.size > 0 && stat.size <= maxBytes;
}

/** Both files of the named sheet exist inside the workspace and the manifest backs the image. */
function verifiedSheet(
  name: string, references: string[], options: Required<ReferenceReviewOptions>,
): boolean {
  if (!SHEET_FILE.test(name)) return false;
  const root = options.workspaceRoot;
  try {
    return locations(root, name, options.bases).some((path) => {
      const imagePath = path.replace(/\.[^./\\]+$/, ".png");
      const manifestPath = path.replace(/\.[^./\\]+$/, ".json");
      if (!usableFile(root, imagePath) || !usableFile(root, manifestPath, MAX_MANIFEST_BYTES)) return false;
      const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (isRecord(manifest) && typeof manifest.image === "string"
        && basename(posix(manifest.image)) !== basename(imagePath)) return false;
      return manifestMatches(manifest, root, references, options);
    });
  } catch {
    return false;
  }
}

function isFidelity(path: string): boolean {
  if (!VISUAL_ASSET.test(path)) return false;
  const name = basename(path, extname(path));
  if (FIDELITY_FOLDER.test(path) || FIDELITY_NAME.test(name)) return true;
  return BRAND_FOLDER.test(path) && !MOOD_NAME.test(name) && !/\.pdf$/i.test(path);
}

function explains(reason: unknown): boolean {
  if (typeof reason !== "string") return false;
  const trimmed = reason.trim();
  return trimmed.length >= MIN_REASON_LENGTH && trimmed.split(/\s+/).length >= MIN_REASON_WORDS
    && SCOPE_TERMS.test(trimmed);
}

/**
 * Undefined when the report names no reference files. `own` limits where a reason may come
 * from besides the report itself, so one file cannot borrow another's.
 */
export function referenceReviewOf(
  report: Record<string, unknown>,
  own?: Array<Record<string, unknown>>,
  options: ReferenceReviewOptions = {},
): ReferenceReview | undefined {
  const listed = listOf(report.references).filter(Boolean);
  if (listed.length === 0) return undefined;
  const references = listed.flatMap((entry) => {
    const path = isRecord(entry) ? entry.path : entry;
    return typeof path === "string" ? [posix(path)] : [];
  });
  const records = [report, ...listOf(report.files)].filter(isRecord);
  const retired = new Set(listOf(report.previousProofs).flatMap(sheetIds));
  const { workspaceRoot, bases = [""], deliverables = [] } = options;
  const proves = (entry: unknown): boolean => {
    if (!sheetIds(entry).some((id) => !retired.has(id))) return false;
    if (workspaceRoot === undefined) return true;
    return namesOf(entry).some((name) =>
      sheetIds(name).some((id) => !retired.has(id))
      && verifiedSheet(name, references, { workspaceRoot, bases, deliverables }));
  };
  return {
    proof: records.some((record) => PROOF_KEYS.some((key) => listOf(record[key]).some(proves))),
    reason: !references.some(isFidelity)
      && (own ? [report, ...own] : records).some(({ referenceCompareReason }) => explains(referenceCompareReason)),
  };
}

/** Moves every recorded compare sheet to `previousProofs`: it shows bytes that have since changed. */
export function retireCompareProofs(report: Record<string, unknown>): void {
  const retired: unknown[] = [];
  const strip = (record: unknown): unknown => {
    if (!isRecord(record)) return record;
    const out = { ...record };
    for (const key of PROOF_KEYS) {
      const entries = listOf(out[key]);
      const kept = entries.filter((entry) => sheetIds(entry).length === 0);
      if (kept.length === entries.length) continue;
      retired.push(...entries.filter((entry) => sheetIds(entry).length > 0));
      if (kept.length > 0) out[key] = kept;
      else delete out[key];
    }
    return out;
  };
  const stripped = strip(report) as Record<string, unknown>;
  if (Array.isArray(stripped.files)) stripped.files = stripped.files.map(strip);
  if (retired.length === 0) return;
  for (const key of PROOF_KEYS) if (!(key in stripped)) delete report[key];
  const all = [...listOf(report.previousProofs), ...retired];
  const unique = [...new Map(all.map((entry) => [JSON.stringify(entry), entry])).values()];
  Object.assign(report, stripped, { previousProofs: unique.slice(-MAX_PREVIOUS_PROOFS) });
}
