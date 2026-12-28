import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { upstream } from "./upstream-manifest.js";
type PiperVoiceAssets = typeof upstream["piper-voices"]["assets"];
export declare const PIPER_VOICES_CACHED = "voices: cached";
export declare const piperTtsVenvDir: (deps: DoctorDeps) => string;
export declare const piperVoicesDir: (deps: DoctorDeps) => string;
export declare const piperTtsBinPath: (deps: DoctorDeps) => string;
export declare function probePiperTts(deps: DoctorDeps, assets?: PiperVoiceAssets): Promise<DoctorItem>;
/** A current package that lacks only voice files; installing it needs no Python tooling. */
export declare function isPiperVoicesOnlyPending(item: DoctorItem | undefined): boolean;
export declare function planPiperTtsInstall(deps: DoctorDeps): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Installs or upgrades the package when needed, then fetches missing or mismatched voice files. */
export declare function installPiperTts(deps: DoctorDeps, signal?: AbortSignal, assets?: PiperVoiceAssets): Promise<DoctorApplyAction>;
export {};
//# sourceMappingURL=doctor-piper-tts.d.ts.map