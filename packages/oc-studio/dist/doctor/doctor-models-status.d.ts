import { resolvePresetRole } from "./doctor-models-preset.js";
import type { OcStudioModelsPreset, ResolvedPresetRole } from "./doctor-models-preset.js";
import type { ModelInfoLike } from "../variants.js";
export interface RoleModelSettings {
    model?: unknown;
    variantsByEffort?: unknown;
    fallback?: unknown;
    disabled?: unknown;
}
export interface MissingModel {
    roleId: string;
    model: string;
}
/**
 * `old -> new` entries for what the preset would replace. `defaultEffort` is the
 * user's, and an explicit `null` fallback stays disabled.
 */
export declare function presetDifferences(current: RoleModelSettings, preset: ResolvedPresetRole): string[];
export interface ModelStates {
    /** Configured models the catalog does not offer; empty when there is no catalog to judge by. */
    missing: MissingModel[];
    /** Differences on configured preset roles whose preset model is available. */
    differences: string[];
}
export type ConfigLayerName = "plugin options" | "project" | "global";
export interface ConfigLayerRoles {
    name: ConfigLayerName;
    roles: Record<string, unknown>;
}
/**
 * Which layer supplies each drifting value, as layer to role ids. `layers` run from highest
 * precedence down; a value none of them sets counts as global.
 */
export declare function driftSources(roles: Record<string, RoleModelSettings>, resolved: readonly ResolvedPresetRole[], layers: readonly ConfigLayerRoles[]): Map<ConfigLayerName, string[]>;
export declare function classifyRoleModels(roles: Record<string, RoleModelSettings>, preset: OcStudioModelsPreset | undefined, catalog: readonly ModelInfoLike[], resolve?: typeof resolvePresetRole): ModelStates;
//# sourceMappingURL=doctor-models-status.d.ts.map