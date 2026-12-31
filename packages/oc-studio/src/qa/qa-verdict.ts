/** Reads reviewer verdicts from untrusted report objects into the canonical vocabulary. */
import { mediaKindOf } from "./qa-media.js";
import type { ReferenceReview } from "./qa-compare-proofs.js";
import type { QaChecks, QaJudgement, QaReportStatus } from "./qa-types.js";

const SYNONYMS = new Map<string, QaReportStatus>([
  ["pass", "pass"], ["passed", "pass"], ["approved", "pass"], ["approved with notes", "pass"],
  ["fail", "fail"], ["failed", "fail"], ["blocked", "fail"], ["rejected", "fail"],
  ["blocked pending specific corrections", "fail"],
  ["incomplete", "incomplete"],
]);
const CHECK_STATES: ReadonlyArray<NonNullable<QaChecks["visual"]>> = ["run", "not_run", "not_applicable"];

const words = (value: string): string => value.toLowerCase().replace(/[\s_-]+/g, " ").trim();

export const normalizeVerdict = (value: unknown): QaReportStatus | undefined =>
  typeof value === "string" ? SYNONYMS.get(words(value)) : undefined;

export function checksOf(value: unknown): QaChecks | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const out: QaChecks = {};
  for (const key of ["visual", "listening", "referenceCompare"] as const) {
    const raw = (value as Record<string, unknown>)[key];
    const state = typeof raw === "string" ? CHECK_STATES.find((entry) => words(entry) === words(raw)) : undefined;
    if (state) out[key] = state;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export const isVisualMedia = (path: string): boolean =>
  ["image", "video"].includes(mediaKindOf(path)) || /\.svg$/i.test(path);

/** `status`, `verdict` and boolean `pass` of one report or `files[]` entry; unknown words are `null`. */
export function signalsOf(record: Record<string, unknown>): Array<QaReportStatus | null> {
  const given = (value: unknown): boolean => value !== undefined && value !== null && value !== "";
  const named = [record.status, record.verdict].filter(given).map((value) => normalizeVerdict(value) ?? null);
  if (!given(record.pass)) return named;
  return [...named, typeof record.pass === "boolean" ? (record.pass ? "pass" : "fail") : null];
}

export function judge(
  signals: Array<QaReportStatus | null>,
  context: {
    technical: QaReportStatus | undefined; checks: QaChecks | undefined; visual: boolean;
    references?: ReferenceReview | undefined;
  },
): QaJudgement {
  if (signals.includes(null)) return { verdictIssue: "unrecognized" };
  const [verdict, ...others] = [...new Set(signals as QaReportStatus[])];
  if (!verdict) return {};
  if (others.length > 0 || (verdict === "pass" && context.technical === "fail")) return { verdictIssue: "conflict" };
  const compare = context.checks?.referenceCompare;
  const references = context.references;
  const unproven = references && !(compare === "not_applicable" ? references.reason : references.proof);
  const unseen = context.checks?.visual === "not_run" || compare === "not_run" || unproven;
  return { verdict: verdict === "pass" && context.visual && unseen ? "incomplete" : verdict };
}
