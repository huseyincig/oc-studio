import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
interface Plan {
    steps: DoctorInstallStep[];
    manualCommand: string;
}
export declare const probeOpenPencil: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planOpenPencilInstall: (deps: DoctorDeps) => Plan;
export declare const probeGltfTransform: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planGltfTransformInstall: (deps: DoctorDeps) => Plan;
export declare const findThree: (deps: DoctorDeps) => {
    dir: string;
    version: string;
} | undefined;
export declare const planThreeInstall: (deps: DoctorDeps) => Plan;
export declare function probeThree(deps: DoctorDeps): Promise<DoctorItem>;
export declare const earshotVenvDir: (deps: DoctorDeps) => string;
export declare const earshotVenvPython: (deps: DoctorDeps) => string;
export declare const earshotCliPath: (deps: DoctorDeps) => string;
export declare function earshotUnsupported(deps: DoctorDeps): string | undefined;
export declare function probeEarshot(deps: DoctorDeps): Promise<DoctorItem>;
export declare function linkEarshot(deps: DoctorDeps): void;
/** Installs the MIT base package from the pinned source archive. `asset` is overridable for tests only. */
export declare function applyEarshotInstall(deps: DoctorDeps, signal?: AbortSignal, asset?: import("./upstream-manifest.js").UpstreamAsset & Required<import("./upstream-manifest.js").UpstreamAsset>): Promise<DoctorApplyAction>;
export {};
//# sourceMappingURL=doctor-media-extensions.d.ts.map