import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
type Tool = "typst" | "gmic";
export declare const typstBinPath: (deps: DoctorDeps) => string;
export declare const gmicBinPath: (deps: DoctorDeps) => string;
export declare function gmicTypstManualCommand(deps: DoctorDeps, target: Tool): string;
export declare const probeTypst: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const probeGmic: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const applyTypstInstall: (deps: DoctorDeps, signal?: AbortSignal) => Promise<DoctorApplyAction>;
export declare const applyGmicInstall: (deps: DoctorDeps, signal?: AbortSignal) => Promise<DoctorApplyAction>;
export {};
//# sourceMappingURL=doctor-gmic-typst.d.ts.map