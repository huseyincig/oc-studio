import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { upstream } from "./upstream-manifest.js";
import type { UpstreamAsset } from "./upstream-manifest.js";
type ClipAssets = typeof upstream["clip-model"]["assets"];
type BinaryTarget = "deepfilternet" | "rhubarb";
export declare const clipModelCacheDir: (deps: DoctorDeps) => string;
export declare function probeClipOnnx(deps: DoctorDeps, assets?: ClipAssets): Promise<DoctorItem>;
export declare function clipOnnxManualCommand(deps: DoctorDeps): string;
/** The caller applies the Node.js gate. `assets` is overridable for tests only. */
export declare function applyClipOnnxInstall(deps: DoctorDeps, signal?: AbortSignal, assets?: ClipAssets): Promise<DoctorApplyAction>;
export declare const deepFilterNetBinPath: (deps: DoctorDeps) => string;
export declare const rhubarbInstallDir: (deps: DoctorDeps) => string;
export declare const rhubarbBinPath: (deps: DoctorDeps) => string;
export declare function binaryManualCommand(target: BinaryTarget, deps: DoctorDeps): string;
export declare const probeDeepFilterNet: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const probeRhubarb: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare function applyDeepFilterNetInstall(deps: DoctorDeps, signal?: AbortSignal, asset?: Required<UpstreamAsset> | undefined): Promise<DoctorApplyAction>;
export declare function applyRhubarbInstall(deps: DoctorDeps, signal?: AbortSignal, asset?: Required<UpstreamAsset> | undefined): Promise<DoctorApplyAction>;
export {};
//# sourceMappingURL=doctor-audio-vision-tools.d.ts.map