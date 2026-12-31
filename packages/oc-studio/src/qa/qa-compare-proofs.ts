/** The `compare_sheet` proofs a QA report records: what counts, and what a revision retires. */
const MAX_PREVIOUS_PROOFS = 16;
const MIN_REASON_LENGTH = 8;
const PROOF_KEYS = ["proofs", "evidence"] as const;
const SHEET_FILE = /(?:^|\/)compare_sheet-([0-9a-f]+)\.(?:png|json)$/i;

export interface ReferenceReview {
  /** A current compare sheet is recorded. */
  proof: boolean;
  /** The reviewer gave the reason a `not_applicable` comparison needs. */
  reason: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value ? [value] : []);

/** Ids of the evidence files an entry names; a bare mode name is a claim, not a proof. */
function sheetIds(entry: unknown): string[] {
  const names = isRecord(entry) ? [entry.image, entry.manifest, entry.path] : [entry];
  return names.flatMap((name) =>
    typeof name === "string" ? (SHEET_FILE.exec(name.trim().replace(/\\/g, "/"))?.[1]?.toLowerCase() ?? []) : []);
}

/**
 * Undefined when the report names no reference files. `own` limits where a reason may come
 * from besides the report itself, so one file cannot borrow another's.
 */
export function referenceReviewOf(
  report: Record<string, unknown>,
  own?: Array<Record<string, unknown>>,
): ReferenceReview | undefined {
  if (!listOf(report.references).some(Boolean)) return undefined;
  const records = [report, ...listOf(report.files)].filter(isRecord);
  const retired = new Set(listOf(report.previousProofs).flatMap(sheetIds));
  return {
    proof: records.some((record) => PROOF_KEYS.some((key) =>
      listOf(record[key]).flatMap(sheetIds).some((id) => !retired.has(id)))),
    reason: (own ? [report, ...own] : records).some(({ referenceCompareReason: reason }) =>
      typeof reason === "string" && reason.trim().length >= MIN_REASON_LENGTH),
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
