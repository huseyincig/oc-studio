export type UpstreamPolicy = "tested" | "exact" | "artifact" | "floor" | "rolling" | "host";
export type UpstreamSource = {
    type: "npm" | "pypi";
    name: string;
} | {
    type: "github";
    repo: string;
    assetPattern?: string;
    includePrereleases?: boolean;
};
export interface UpstreamAsset {
    url: string;
    sha256: string;
    bytes?: number;
}
interface PinnedComponent {
    policy: "tested" | "exact";
    source: UpstreamSource;
    version: string;
    spec: string;
}
interface ArtifactComponent<Keys extends string> {
    policy: "artifact";
    source: UpstreamSource;
    version: string;
    assets: Record<Keys, UpstreamAsset>;
}
interface FloorComponent {
    policy: "floor";
    min: string;
    spec?: string;
}
interface RollingComponent {
    policy: "rolling";
    spec?: string;
}
declare const PIPER_VOICES: readonly ["en_US-ljspeech-medium", "en_US-joe-medium", "de_DE-thorsten-medium", "de_DE-thorsten_emotional-medium", "de_DE-kerstin-medium", "fr_FR-siwis-medium", "fr_FR-gilles-medium"];
declare const PIPER_VOICE_FILES: readonly ["onnx", "onnx.json", "MODEL_CARD"];
type PiperVoiceAsset = `${typeof PIPER_VOICES[number]}.${typeof PIPER_VOICE_FILES[number]}`;
declare const CLIP_MODEL_FILES: readonly ["config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"];
declare const DEEPFILTERNET_PLATFORMS: readonly ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "win32-x64"];
declare const RHUBARB_PLATFORMS: readonly ["linux-x64", "darwin-x64", "win32-x64"];
declare const TYPST_PLATFORMS: readonly ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "win32-x64", "win32-arm64"];
declare const OPENPENCIL_SKILL_FILES: readonly ["LICENSE.txt", "SKILL.md", "references/cli.md", "references/design-authoring.md", "references/mcp-setup.md", "references/scripting.md"];
type ReleaseBinaries<Keys extends string> = ArtifactComponent<Keys> & {
    releasePage: string;
    assets: Record<Keys, Required<UpstreamAsset>>;
};
export interface UpstreamComponents {
    hyperframes: PinnedComponent;
    makemyclip: PinnedComponent;
    "seslen-tts": PinnedComponent;
    "piper-tts": PinnedComponent & {
        license: string;
        releasePage: string;
    };
    "piper-voices": {
        policy: "exact";
        version: string;
        assets: Record<PiperVoiceAsset, Required<UpstreamAsset>>;
    };
    uv: ArtifactComponent<"win32-x64" | "win32-arm64" | "darwin-x64" | "darwin-arm64" | "linux-x64" | "linux-arm64"> & {
        releasePage: string;
    };
    "antv-infographic": PinnedComponent;
    openpencil: PinnedComponent;
    three: PinnedComponent;
    "gltf-transform": PinnedComponent;
    earshot: ArtifactComponent<"source"> & {
        releasePage: string;
        assets: {
            source: Required<UpstreamAsset>;
        };
    };
    echarts: PinnedComponent;
    katex: PinnedComponent;
    viz: PinnedComponent;
    "clip-onnx": PinnedComponent;
    "clip-model": {
        policy: "exact";
        version: string;
        assets: Record<typeof CLIP_MODEL_FILES[number], Required<UpstreamAsset>>;
    };
    deepfilternet: ReleaseBinaries<typeof DEEPFILTERNET_PLATFORMS[number]>;
    rhubarb: ReleaseBinaries<typeof RHUBARB_PLATFORMS[number]>;
    zxing: PinnedComponent;
    "openpencil-skills": {
        policy: "exact";
        version: string;
        assets: Record<typeof OPENPENCIL_SKILL_FILES[number], Required<UpstreamAsset>>;
    };
    typst: ReleaseBinaries<typeof TYPST_PLATFORMS[number]>;
    /** Rolling through package managers; only the Windows archive is pinned. */
    gmic: {
        policy: "rolling";
        source: UpstreamSource;
        version: string;
        releasePage: string;
        assets: Record<"win32-x64", Required<UpstreamAsset>>;
    };
    "whisper-cpp": ArtifactComponent<"linux-x64" | "linux-arm64" | "win32-x64" | "win32-arm64"> & {
        releasePage: string;
    };
    realesrgan: ArtifactComponent<"win32" | "darwin" | "linux"> & {
        releasePage: string;
    };
    tessdata: ArtifactComponent<"tur" | "deu" | "eng" | "fra"> & {
        baseUrl: string;
    };
    "whisper-model": {
        policy: "artifact";
        assets: {
            "ggml-small": Required<UpstreamAsset>;
        };
    };
    cmudict: {
        policy: "artifact";
        assets: Record<"dict" | "license", Required<UpstreamAsset>>;
    };
    node: FloorComponent;
    "node-makemyclip": FloorComponent;
    inkscape: FloorComponent;
    gimp: FloorComponent;
    krita: FloorComponent;
    "yt-dlp": FloorComponent & {
        spec: string;
    };
    scenedetect: RollingComponent;
    rembg: RollingComponent;
    ffmpeg: RollingComponent;
    tesseract: RollingComponent;
    opencode: {
        policy: "host";
        source: UpstreamSource;
        min: string;
        below: string;
    };
    "gui-contract": {
        policy: "host";
        version: string;
    };
}
export interface UpstreamManifest {
    schemaVersion: 1;
    components: UpstreamComponents;
}
/** Validates a manifest (JSON text or parsed value) and expands its `{version}` templates. */
export declare function loadUpstreamManifest(raw: unknown): UpstreamManifest;
export declare const upstream: UpstreamComponents;
/** The package spec handed to npm, pip, or uv. */
export declare function installSpec(id: keyof UpstreamComponents): string;
/** Drops trailing `.0` segments for display, e.g. `24.0.0` becomes `24`. */
export declare function shortVersion(version: string): string;
/** Orders two versions of the same scheme; `undefined` when they cannot be compared. */
export declare function compareVersions(a: string, b: string): -1 | 0 | 1 | undefined;
/** True when `version` is comparable with and older than `reference`. */
export declare function isOlderVersion(version: string | undefined, reference: string): boolean;
/** Informational note for a version above the tested pin, or `undefined`. */
export declare function newerThanTestedNote(version: string | undefined, tested: string): string | undefined;
export {};
//# sourceMappingURL=upstream-manifest.d.ts.map