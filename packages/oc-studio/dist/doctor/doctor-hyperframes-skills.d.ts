import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
/** Returns deduplicated OpenCode/agents skill root directories inspected for HyperFrames skills. */
export declare function hyperframesSkillRoots(deps: DoctorDeps): string[];
/** Scans OpenCode and agents skill roots for installed upstream HyperFrames core skills (never deletes upstream skills). */
export declare function probeHyperframesSkills(deps: DoctorDeps): Promise<DoctorItem>;
//# sourceMappingURL=doctor-hyperframes-skills.d.ts.map