import type { DoctorApplyOptions, DoctorApplyResult, DoctorDeps } from "./doctor-types.js";
export { planInstallTarget } from "./doctor-install-catalog.js";
export type { DoctorInstallPlan, DoctorInstallStep } from "./doctor-install-catalog.js";
export type { DoctorApplyOptions } from "./doctor-types.js";
/** Applies install/fix targets sequentially, re-probing before and after. */
export declare function applyDoctor(deps: DoctorDeps, options: DoctorApplyOptions): Promise<DoctorApplyResult>;
//# sourceMappingURL=doctor-installers.d.ts.map