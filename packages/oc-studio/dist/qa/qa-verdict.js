/** Reads reviewer verdicts from untrusted report objects into the canonical vocabulary. */
import { mediaKindOf } from "./qa-media.js";
const SYNONYMS = new Map([
    ["pass", "pass"], ["passed", "pass"], ["approved", "pass"], ["approved with notes", "pass"],
    ["fail", "fail"], ["failed", "fail"], ["blocked", "fail"], ["rejected", "fail"],
    ["blocked pending specific corrections", "fail"],
    ["incomplete", "incomplete"],
]);
const CHECK_STATES = ["run", "not_run", "not_applicable"];
const words = (value) => value.toLowerCase().replace(/[\s_-]+/g, " ").trim();
export const normalizeVerdict = (value) => typeof value === "string" ? SYNONYMS.get(words(value)) : undefined;
export function checksOf(value) {
    if (typeof value !== "object" || value === null)
        return undefined;
    const out = {};
    for (const key of ["visual", "listening", "referenceCompare"]) {
        const raw = value[key];
        const state = typeof raw === "string" ? CHECK_STATES.find((entry) => words(entry) === words(raw)) : undefined;
        if (state)
            out[key] = state;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}
export const isVisualMedia = (path) => ["image", "video"].includes(mediaKindOf(path)) || /\.svg$/i.test(path);
/** `status`, `verdict` and boolean `pass` of one report or `files[]` entry; unknown words are `null`. */
export function signalsOf(record) {
    const given = (value) => value !== undefined && value !== null && value !== "";
    const named = [record.status, record.verdict].filter(given).map((value) => normalizeVerdict(value) ?? null);
    if (!given(record.pass))
        return named;
    return [...named, typeof record.pass === "boolean" ? (record.pass ? "pass" : "fail") : null];
}
export function judge(signals, context) {
    if (signals.includes(null))
        return { verdictIssue: "unrecognized" };
    const [verdict, ...others] = [...new Set(signals)];
    if (!verdict)
        return {};
    if (others.length > 0 || (verdict === "pass" && context.technical === "fail"))
        return { verdictIssue: "conflict" };
    const compare = context.checks?.referenceCompare;
    const references = context.references;
    const unproven = references && !(compare === "not_applicable" ? references.reason : references.proof);
    const unseen = context.checks?.visual === "not_run" || compare === "not_run" || unproven;
    return { verdict: verdict === "pass" && context.visual && unseen ? "incomplete" : verdict };
}
//# sourceMappingURL=qa-verdict.js.map