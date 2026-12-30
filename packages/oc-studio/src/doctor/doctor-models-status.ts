/** Compares configured role models with the live catalog and the bundled preset. */
import type { RoleFallback, VariantsByEffort } from "../config.js";
import { catalogOffers, resolvePresetRole } from "./doctor-models-preset.js";
import type { OcStudioModelsPreset, ResolvedPresetRole } from "./doctor-models-preset.js";
import type { ModelInfoLike } from "../variants.js";

const TIERS = ["low", "balanced", "deep"] as const;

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

function variantsText(value: unknown): string {
  const variants = (value ?? {}) as VariantsByEffort;
  const parts = TIERS.filter((tier) => variants[tier]).map((tier) => `${tier}=${variants[tier]}`);
  return parts.join(",") || "none";
}

function fallbackText(value: unknown): string {
  if (value === null) return "disabled";
  const fallback = value as Partial<RoleFallback> | undefined;
  return fallback?.model ? `${fallback.model} (${variantsText(fallback.variantsByEffort)})` : "none";
}

/**
 * `old -> new` entries for what the preset would replace. `defaultEffort` is the
 * user's, and an explicit `null` fallback stays disabled.
 */
export function presetDifferences(current: RoleModelSettings, preset: ResolvedPresetRole): string[] {
  const changes: string[] = [];
  const model = typeof current.model === "string" && current.model.trim() ? current.model.trim() : "(unset)";
  if (model !== preset.model) changes.push(`${preset.roleId} model ${model} -> ${preset.model}`);
  const variants = variantsText(current.variantsByEffort);
  if (variants !== variantsText(preset.variantsByEffort)) {
    changes.push(`${preset.roleId} variantsByEffort ${variants} -> ${variantsText(preset.variantsByEffort)}`);
  }
  if (preset.fallback && current.fallback !== null) {
    const fallback = fallbackText(current.fallback);
    if (fallback !== fallbackText(preset.fallback)) {
      changes.push(`${preset.roleId} fallback ${fallback} -> ${fallbackText(preset.fallback)}`);
    }
  }
  return changes;
}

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

const PRESET_FIELDS = ["model", "variantsByEffort", "fallback"] as const;

/**
 * Which layer supplies each drifting value, as layer to role ids. `layers` run from highest
 * precedence down; a value none of them sets counts as global.
 */
export function driftSources(
  roles: Record<string, RoleModelSettings>,
  resolved: readonly ResolvedPresetRole[],
  layers: readonly ConfigLayerRoles[],
): Map<ConfigLayerName, string[]> {
  const sources = new Map<ConfigLayerName, string[]>();
  for (const preset of resolved) {
    const role = roles[preset.roleId];
    if (!role || role.disabled === true || presetDifferences(role, preset).length === 0) continue;
    // Matching the preset everywhere else isolates the drift of one field.
    const exact = { model: preset.model, variantsByEffort: preset.variantsByEffort, fallback: preset.fallback };
    for (const field of PRESET_FIELDS) {
      if (presetDifferences({ ...exact, [field]: role[field] }, preset).length === 0) continue;
      const layer = layers.find((entry) =>
        (entry.roles[preset.roleId] as RoleModelSettings | undefined)?.[field] !== undefined);
      const name = layer?.name ?? "global";
      const ids = sources.get(name) ?? [];
      if (!ids.includes(preset.roleId)) sources.set(name, [...ids, preset.roleId]);
    }
  }
  return sources;
}

export function classifyRoleModels(
  roles: Record<string, RoleModelSettings>,
  preset: OcStudioModelsPreset | undefined,
  catalog: readonly ModelInfoLike[],
  resolve: typeof resolvePresetRole = resolvePresetRole,
): ModelStates {
  const states: ModelStates = { missing: [], differences: [] };
  if (catalog.length === 0) return states;
  for (const [roleId, role] of Object.entries(roles)) {
    if (role.disabled === true || typeof role.model !== "string" || !role.model.trim()) continue;
    if (!catalogOffers(catalog, role.model)) states.missing.push({ roleId, model: role.model });
    const recommended = preset && Object.hasOwn(preset.roles, roleId) ? preset.roles[roleId] : undefined;
    const resolved = recommended && resolve(roleId, recommended, catalog);
    if (resolved) states.differences.push(...presetDifferences(role, resolved));
  }
  return states;
}
