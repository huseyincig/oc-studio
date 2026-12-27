import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
export declare const seslenTtsVenvDir: (deps: DoctorDeps) => string;
export declare const seslenTtsVenvPython: (deps: DoctorDeps) => string;
export declare const seslenTtsCliPath: (deps: DoctorDeps) => string;
export declare function probeSeslenTts(deps: DoctorDeps): Promise<DoctorItem>;
/** The single download-only step that fetches the voice weights into the cache. */
export declare function planSeslenTtsPrewarm(deps: DoctorDeps): {
    steps: DoctorInstallStep[];
    manualCommand: string;
};
/** After venv and pip succeeded, only the pre-warm command is worth re-running by hand. */
export declare function seslenFailureManual(deps: DoctorDeps, failedArgs: readonly string[], fallback: string): string;
/** Explains that a failed weight download leaves a usable package behind. */
export declare function noteSeslenPrewarmFailure(action: DoctorApplyAction, failedArgs: readonly string[]): DoctorApplyAction;
/** Plans the isolated venv; uv brings its own Python 3.12, otherwise a system Python is used. */
export declare function planSeslenTtsInstall(deps: DoctorDeps, options?: {
    prewarmOnly?: boolean;
}): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Best-effort links the managed `seslen-tts` CLI into `~/.local/bin` on POSIX. */
export declare function linkSeslenTts(deps: DoctorDeps): void;
//# sourceMappingURL=doctor-seslen-tts.d.ts.map