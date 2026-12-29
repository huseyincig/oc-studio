import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
export declare const RETIRED_MANAGED_TOOLS: readonly ["edge-tts", "ema-lightning"];
export declare function probeRetiredTools(deps: DoctorDeps): DoctorItem;
export declare function applyRetiredToolsCleanup(deps: DoctorDeps): DoctorApplyAction;
//# sourceMappingURL=doctor-retired-tools.d.ts.map