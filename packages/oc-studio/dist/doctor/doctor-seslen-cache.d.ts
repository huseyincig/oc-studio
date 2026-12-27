import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
/** The optional `--denetim` recognizer is deliberately not part of this set. */
export declare const SESLEN_VOICE_FILES: readonly ["metin.onnx", "ses.onnx", "stiller.npz", "sesler.json", "semboller.json"];
export declare const SESLEN_VOICE_CACHED = "voice-weights: cached";
export declare const SESLEN_VOICE_MISSING = "voice-weights: missing";
export type SeslenVoiceCache = {
    cached: true;
    dir: string;
} | {
    cached: false;
};
/** True when the tested managed package is installed and only the voice weights are absent. */
export declare function isSeslenPrewarmPending(item: DoctorItem | undefined): boolean;
export declare function findSeslenVoiceCache(deps: DoctorDeps): SeslenVoiceCache;
//# sourceMappingURL=doctor-seslen-cache.d.ts.map