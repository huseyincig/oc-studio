import { DOCTOR_TARGET_IDS } from "./doctor-types.js";
/** "recommended" is derived from the saved languages, so without them it selects nothing. */
export function assertRecommendable(includeRecommended, configured) {
    if (includeRecommended && !configured) {
        throw new TypeError('languages-required: "recommended" needs production languages; call oc_doctor_apply again with productionLanguages (for example ["tr","en"]).');
    }
}
export const isBundleId = (target) => target === "all" || target === "extended";
/** Validates and deduplicates requested apply targets; empty only when recommendations are included. */
export function validateTargets(raw, allowEmpty) {
    if (!Array.isArray(raw) || (raw.length === 0 && !allowEmpty)) {
        throw new TypeError("invalid-targets: targets must be a non-empty array.");
    }
    const allowed = new Set(["all", "extended", ...DOCTOR_TARGET_IDS]);
    for (const target of raw) {
        if (typeof target !== "string" || !allowed.has(target)) {
            throw new TypeError(`invalid-targets: unknown target ${String(target)}`);
        }
    }
    return [...new Set(raw)];
}
//# sourceMappingURL=doctor-apply-targets.js.map