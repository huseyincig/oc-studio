import type { EffortMode, EffortTier, RoleFallback, VariantsByEffort } from "../config.js";
import type { CreativeLabConfig } from "../creative-lab-config.js";
import type { ModelInfoLike } from "../variants.js";
import type { DoctorDeps } from "./doctor-types.js";
/** One role entry loaded declaratively from the bundled recommended preset. */
export interface OcStudioModelsPresetRole {
    model: string;
    defaultEffort: EffortMode;
    variantsByEffort?: VariantsByEffort;
    fallback?: RoleFallback;
}
/** Declarative recommended role model and variant preset. */
export interface OcStudioModelsPreset {
    /** Plain global settings; the Creative Lab is kept apart because it needs catalog filtering. */
    global?: Record<string, unknown>;
    creativeLab?: CreativeLabConfig;
    roles: Record<string, OcStudioModelsPresetRole>;
}
export interface ResolvedPresetRole extends OcStudioModelsPresetRole {
    roleId: string;
}
/** Loads the recommended preset declaratively from the package examples directory. */
export declare function loadOcStudioModelsPreset(deps: DoctorDeps): OcStudioModelsPreset | undefined;
/** Subscription profiles of `examples/role-model-profiles.md`, the only source of their tables. */
export declare const MODEL_PROFILE_IDS: readonly ["go", "claude", "openai", "gemini", "go-claude", "go-openai", "go-gemini", "claude-openai", "claude-gemini", "openai-gemini", "go-claude-openai", "go-claude-gemini", "go-openai-gemini", "claude-openai-gemini", "go-claude-openai-gemini"];
export type ModelProfileId = (typeof MODEL_PROFILE_IDS)[number];
export declare const MODEL_PROFILES_FILE = "role-model-profiles.md";
/** The one role exception the reference states in prose, below its effort table. */
export declare const ROLE_EFFORT_EXCEPTIONS: Map<string, Partial<Record<EffortTier, string>>>;
/** The reference's effort mapping for a role on a model, limited to what the catalog entry offers. */
export declare function documentedVariants(deps: DoctorDeps, roleId: string, model: string, modelInfo: ModelInfoLike): VariantsByEffort | undefined;
/** One profile of the reference in preset form; undefined when anything about it is unexpected. */
export declare function loadOcStudioModelProfile(deps: DoctorDeps, profileId: ModelProfileId): OcStudioModelsPreset | undefined;
export declare function loadLiveCatalog(deps: DoctorDeps): Promise<ModelInfoLike[]>;
/** False only when the reference is readable and no catalog entry offers it. */
export declare function catalogOffers(catalog: readonly ModelInfoLike[], model: string): boolean;
/** Undefined when the primary is unavailable; a fallback never stands in for it. */
export declare function resolvePresetRole(roleId: string, role: OcStudioModelsPresetRole, catalog: readonly ModelInfoLike[]): ResolvedPresetRole | undefined;
/**
 * A profile role on exactly the named providers. Without its primary the single fallback stands
 * in, with no further fallback; undefined when neither is offered.
 */
export declare function resolveProfileRole(roleId: string, role: OcStudioModelsPresetRole, catalog: readonly ModelInfoLike[]): (ResolvedPresetRole & {
    temporary: boolean;
}) | undefined;
export declare function resolvePresetCreativeLab(lab: CreativeLabConfig | undefined, catalog: readonly ModelInfoLike[]): CreativeLabConfig | undefined;
export declare function formatPresetRole(entry: ResolvedPresetRole): string;
//# sourceMappingURL=doctor-models-preset.d.ts.map