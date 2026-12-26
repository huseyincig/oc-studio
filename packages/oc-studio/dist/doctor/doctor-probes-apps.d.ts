import { type BinaryProbe } from "./doctor-probe-helper.js";
import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
export { isSupportedNodeVersion, parseFfmpegVersion, parseGimpVersion, parseHyperframesVersion, parseInkscapeVersion, parseKritaVersion, parseNodeVersion, parseVersionParts, type VersionParts, } from "./doctor-probe-helper.js";
export { probeEdgeTts, probeRealesrgan, probeRembg, probeYtDlp } from "./doctor-local-tools.js";
export { HYPERFRAMES_ALLOWED_SKILLS, HYPERFRAMES_CORE_SKILLS } from "../studio-allowlist.js";
export { hyperframesSkillRoots, probeHyperframesSkills } from "./doctor-hyperframes-skills.js";
/** Probes Inkscape against the manifest version floor. */
export declare function probeInkscape(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes GIMP 3.x and flags GIMP 2.x as unsupported. */
export declare function probeGimp(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes Krita and accepts 5.x and newer. */
export declare function probeKrita(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes FFmpeg and ffprobe together; both are required. */
export declare function probeFfmpeg(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes Node.js against the HyperFrames version floor. */
export declare function probeNode(deps: DoctorDeps): Promise<DoctorItem>;
/** Locates a runnable HyperFrames CLI without inspecting its render readiness. */
export declare function findHyperframesBinary(deps: DoctorDeps): Promise<BinaryProbe | undefined>;
/** Probes the upstream HyperFrames CLI and its headless Chrome browser. */
export declare function probeHyperframes(deps: DoctorDeps): Promise<DoctorItem>;
/** Runs every application/CLI probe. */
export declare function probeApps(deps: DoctorDeps): Promise<DoctorItem[]>;
//# sourceMappingURL=doctor-probes-apps.d.ts.map