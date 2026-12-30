import type { HardwareConfig } from "../hardware-config.js";
import type { HardwareReport } from "./hardware-profile.js";
import type { ModelProfileId } from "./doctor-models-preset.js";
/** Every concrete target accepted by `oc_doctor_apply` (plus `"all"` at the tool boundary). */
export declare const DOCTOR_TARGET_IDS: readonly ["uv", "retired-tools", "inkscape", "gimp", "krita", "krita-bridge", "ffmpeg", "hyperframes", "hyperframes-skills", "yt-dlp", "realesrgan", "rembg", "tesseract", "seslen-tts", "piper-tts", "cmudict", "antv-infographic", "openpencil", "three", "gltf-transform", "earshot", "echarts", "katex", "viz", "clip-onnx", "deepfilternet", "rhubarb", "zxing", "openpencil-skills", "typst", "gmic", "scenedetect", "makemyclip", "makemyclip-skills", "whisper-cpp", "whisper-model", "opencode-config", "oc-studio-models", "studio-isolation", "repo-update"];
export type DoctorTargetId = (typeof DOCTOR_TARGET_IDS)[number];
/** Add-on tool ids, kept as public API; their statuses follow the same rules as every other tool. */
export declare const DOCTOR_OPTIONAL_TARGETS: readonly DoctorTargetId[];
/** Targets expanded from `"all"`: every environment tool; the rest are explicit-only. */
export declare const DOCTOR_ALL_TARGETS: readonly DoctorTargetId[];
/** Which OpenCode config file(s) a doctor run inspects or patches. */
export declare const DOCTOR_SCOPES: readonly ["all", "project", "global"];
export type DoctorScope = (typeof DOCTOR_SCOPES)[number];
export type DoctorStatus = "ok" | "missing" | "outdated" | "unsupported" | "warning" | "error" | "skipped";
export type DoctorErrorCode = "confirmation-required" | "invalid-targets" | "invalid-scope" | "aborted" | "permission-denied" | "node-too-old" | "git-dirty" | "not-a-checkout" | "source-missing" | "config-invalid" | "config-io-error" | "timeout" | "not-found" | "unsupported" | "command-failed" | "unknown";
/** Nothing can install this here, unlike an `unsupported` version that an upgrade would fix. */
export declare const isPlatformUnsupported: (item: DoctorItem) => boolean;
export interface DoctorItem {
    id: string;
    target?: DoctorTargetId;
    title: string;
    status: DoctorStatus;
    summary: string;
    fixable: boolean;
    version?: string;
    path?: string;
    detail?: string;
    hint?: string;
    errorCode?: DoctorErrorCode;
    installCommand?: string;
    /** Configured values differ from a preset that could replace them on explicit request. */
    replaceable?: boolean;
    /** The `scope` that replacement has to be applied with to take effect. */
    replaceScope?: "global" | "project";
}
export interface DoctorApplyOptions {
    confirm?: boolean;
    targets: readonly string[];
    scope?: DoctorScope;
    signal?: AbortSignal;
    /** Also install what the saved production languages call for. */
    includeRecommended?: boolean;
    /** Replace configured role models with the preset; needs an explicit "oc-studio-models" target. */
    overwriteModels?: boolean;
    /** Apply this subscription profile instead of the Go preset; needs the same target. */
    modelProfile?: ModelProfileId;
}
export interface LanguageDownloadEstimate {
    target: DoctorTargetId;
    label: string;
    approxMB: number | null;
}
export interface LanguageInstallPlan {
    configured: boolean;
    languages: string[];
    recommendedTargets: DoctorTargetId[];
    deferredTargets: DoctorTargetId[];
    alreadyInstalled: DoctorTargetId[];
    ocrLanguages: string[];
    upfrontDownloads: LanguageDownloadEstimate[];
    firstUseDownloads: LanguageDownloadEstimate[];
    notes: string[];
}
export interface DoctorReport {
    /** The loaded package's capability inventory, when the file exists. */
    capabilityInventoryPath?: string;
    /** The loaded package's subscription model profiles, when the file exists. */
    modelProfilesPath?: string;
    ok: boolean;
    platform: NodeJS.Platform;
    scope: DoctorScope;
    workspaceDir: string;
    items: DoctorItem[];
    missing: DoctorTargetId[];
    outdated: DoctorTargetId[];
    warnings: string[];
    /** Set when only the hardware fast path ran. */
    section?: "hardware";
    hardware?: HardwareReport;
    languagePlan?: LanguageInstallPlan;
}
export type DoctorApplyActionStatus = "installed" | "fixed" | "already_ok" | "failed" | "skipped";
export interface DoctorApplyAction {
    target: DoctorTargetId;
    status: DoctorApplyActionStatus;
    message: string;
    command?: string[];
    errorCode?: DoctorErrorCode;
    exitCode?: number;
    restartRequired?: boolean;
}
export interface DoctorApplyDiff {
    fixed: DoctorTargetId[];
    remaining: DoctorTargetId[];
    regressed: DoctorTargetId[];
}
export interface DoctorApplyResult {
    ok: boolean;
    scope: DoctorScope;
    requested: DoctorTargetId[];
    actions: DoctorApplyAction[];
    before: DoctorReport;
    after: DoctorReport;
    diff: DoctorApplyDiff;
    productionLanguages?: {
        status: "saved" | "unchanged";
        path: string;
        languages: string[];
        effective: string[];
    };
}
export interface DoctorExecOptions {
    timeoutMs?: number;
    signal?: AbortSignal;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    /** Exact secret-looking env keys this one subprocess still receives; everything else stays scrubbed. */
    preserveEnvKeys?: readonly string[];
    /** Tail capture size per stream; defaults to 4096, at most 65536. */
    maxCaptureChars?: number;
}
export interface DoctorExecResult {
    file: string;
    args: string[];
    ok: boolean;
    status: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    truncated: boolean;
    aborted: boolean;
    error?: string;
    errorCode?: string;
}
export type DoctorExec = (file: string, args: string[], options?: DoctorExecOptions) => Promise<DoctorExecResult>;
/** Injectable environment for deterministic probes, patch planning, and installs. */
export interface DoctorDeps {
    platform: NodeJS.Platform;
    /** Overrides `process.arch` when picking a release asset. */
    arch?: string;
    env: NodeJS.ProcessEnv;
    homeDir: string;
    workspaceDir: string;
    packageRoot: string;
    exec: DoctorExec;
    existsSync: (candidatePath: string) => boolean;
    readText: (candidatePath: string) => string | undefined;
    readDir: (candidatePath: string) => string[];
    mtimeMs: (candidatePath: string) => number | undefined;
    fetchImpl: typeof fetch;
    signal?: AbortSignal;
    mcpList?: () => Promise<unknown> | unknown;
    listModels?: () => Promise<unknown> | unknown;
    reloadMcp?: () => Promise<void> | void;
    reloadSkill?: () => Promise<void> | void;
    reloadAgent?: () => Promise<void>;
    /** Bound to the calling session; resolves to the model ref it was switched to. */
    syncDirectorSession?: () => Promise<string | undefined>;
    hardwareConfig?: () => HardwareConfig | undefined;
    /** The host's plugin options, the last config layer `loadConfig` applies. */
    pluginOptions?: Record<string, unknown>;
    system?: () => {
        cpuModel: string;
        threads: number;
        totalMemBytes: number;
    };
}
/** Creates complete doctor dependencies, merging explicit test overrides over host defaults. */
export declare function createDoctorDeps(overrides?: Partial<DoctorDeps>): DoctorDeps;
/** Returns the canonical label for a target, used in reports, prompts, and messages. */
export declare function doctorTargetTitle(target: DoctorTargetId): string;
//# sourceMappingURL=doctor-types.d.ts.map