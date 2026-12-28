import type { DoctorTargetId } from "./doctor-types.js";
/** "recommended" is derived from the saved languages, so without them it selects nothing. */
export declare function assertRecommendable(includeRecommended: boolean | undefined, configured: boolean | undefined): void;
/** Keywords that expand to several targets. */
export type DoctorBundleId = "all" | "extended";
export declare const isBundleId: (target: string) => target is DoctorBundleId;
/** Validates and deduplicates requested apply targets; empty only when recommendations are included. */
export declare function validateTargets(raw: readonly string[], allowEmpty: boolean): Array<DoctorTargetId | DoctorBundleId>;
//# sourceMappingURL=doctor-apply-targets.d.ts.map