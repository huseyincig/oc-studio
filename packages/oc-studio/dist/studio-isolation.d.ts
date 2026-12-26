import type { DoctorApplyAction, DoctorDeps, DoctorItem, DoctorScope } from "./doctor/doctor-types.js";
/** Reports whether an isolation block written by an older version lacks current allows. */
export declare function probeStudioIsolation(deps: DoctorDeps, scope?: DoctorScope): DoctorItem | undefined;
export declare function applyStudioIsolation(deps: DoctorDeps): Promise<DoctorApplyAction>;
//# sourceMappingURL=studio-isolation.d.ts.map