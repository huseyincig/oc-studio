import type { ModelProfileId } from "./doctor-models.js";
import type { DoctorApplyAction, DoctorDeps, DoctorScope } from "./doctor-types.js";
/** Applies the role model preset, reloads agents, then moves the director session onto it. */
export declare function applyModelsWithReload(deps: DoctorDeps, scope: DoctorScope, overwriteModels: boolean, modelProfile?: ModelProfileId): Promise<DoctorApplyAction>;
//# sourceMappingURL=doctor-models-apply.d.ts.map