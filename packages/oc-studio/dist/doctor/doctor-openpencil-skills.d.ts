import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
export declare function openPencilSkillInstallDir(deps: DoctorDeps): string;
export declare function probeOpenPencilSkills(deps: DoctorDeps): Promise<DoctorItem>;
export declare function openPencilSkillsManualCommand(deps: DoctorDeps): string;
export declare function applyOpenPencilSkillsInstall(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction>;
//# sourceMappingURL=doctor-openpencil-skills.d.ts.map