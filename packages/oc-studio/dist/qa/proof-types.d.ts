export declare const PROOF_MODES: readonly ["contact_sheet", "compare_sheet", "detail_crops", "svg_audit", "safe_zone_overlay", "alpha_matte", "value_proof", "region_contrast", "print_meta"];
export type ProofMode = (typeof PROOF_MODES)[number];
export declare const SAFE_ZONE_PRESETS: readonly ["instagram_4x5", "reels_9x16", "youtube_16x9", "print_a4_bleed"];
export type SafeZonePreset = (typeof SAFE_ZONE_PRESETS)[number];
export interface Region {
    x: number;
    y: number;
    width: number;
    height: number;
    label?: string;
}
export interface Crop extends Region {
    zoom?: number;
}
export interface Insets {
    top?: number;
    right?: number;
    bottom?: number;
    left?: number;
}
export interface ProofRequest {
    mode: ProofMode;
    deliverable: string;
    projectDir?: string;
    files?: string[];
    referencePath?: string;
    candidatePath?: string;
    crops?: Crop[];
    regions?: Region[];
    preset?: SafeZonePreset;
    margins?: Insets;
    feedStrip?: boolean;
}
export interface ProofSource {
    path: string;
    sha256: string;
    width?: number;
    height?: number;
}
export interface ProofResult {
    mode: ProofMode;
    deliverable: string;
    outputDir: string;
    /** Workspace-relative evidence image; absent for the data-only audits. */
    image?: string;
    manifest: string;
    sources: ProofSource[];
    metrics: Record<string, unknown>;
    notes: string[];
}
//# sourceMappingURL=proof-types.d.ts.map