import { lstatSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type { ModelInfoLike } from "../variants.js";
import type { CreativeLabConfig } from "../creative-lab-config.js";
import { resolveGlobalConfigFile } from "../config-paths.js";
import { isEffortMode, loadConfig } from "../config.js";
import { ConfigLockTimeoutError, withConfigWriteLock } from "./config-write-lock.js";
import { writeFileAtomicSync } from "./doctor-config-patch.js";
import {
  MODEL_PROFILES_FILE,
  MODEL_PROFILE_IDS,
  formatPresetRole,
  loadLiveCatalog,
  loadOcStudioModelProfile,
  loadOcStudioModelsPreset,
  resolvePresetCreativeLab,
  resolvePresetRole,
  resolveProfileRole,
} from "./doctor-models-preset.js";
import type {
  ModelProfileId,
  OcStudioModelsPreset,
  OcStudioModelsPresetRole,
  ResolvedPresetRole,
} from "./doctor-models-preset.js";
import { classifyRoleModels, driftSources, presetDifferences } from "./doctor-models-status.js";
import type { ConfigLayerRoles } from "./doctor-models-status.js";
import { isProjectConfigPathConfined } from "./doctor-opencode-config.js";
import { pathApiFor } from "./doctor-path.js";
import { doctorTargetTitle } from "./doctor-types.js";
import type {
  DoctorApplyAction,
  DoctorDeps,
  DoctorErrorCode,
  DoctorItem,
  DoctorScope,
  DoctorTargetId,
} from "./doctor-types.js";

export { MODEL_PROFILE_IDS, loadOcStudioModelProfile, loadOcStudioModelsPreset } from "./doctor-models-preset.js";
export type { ModelProfileId, OcStudioModelsPreset, OcStudioModelsPresetRole } from "./doctor-models-preset.js";

const MODEL_TARGET: DoctorTargetId = "oc-studio-models";
const ALL_ASSIGNED_SUMMARY = "All agency roles have explicit model assignments.";
const NO_OVERRIDES_SUMMARY =
  "No role-specific model overrides configured; roles inherit the active session model.";
const NO_OVERRIDES_HINT =
  "Roles inherit the active session model. For optional explicit role models, see examples/oc-studio.example.json and examples/oc-studio.opencode-go.json.";
const PRESET_HINT =
  'This recommendation is explicit-only and never included by "all". oc_doctor_apply (targets: ["oc-studio-models"], confirm: true) writes the global oc-studio.json (~/.config/opencode/oc-studio.json) by default; pass scope: "project" for .opencode/oc-studio.json.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExplicitModel(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * The one `oc-studio.json` a doctor write targets. Both layers pick the file `loadConfig`
 * reads, so a legacy `%APPDATA%` or root project file is never shadowed.
 */
export function studioConfigPath(deps: DoctorDeps, layer: "global" | "project"): string {
  if (layer === "global") return resolveGlobalConfigFile(undefined, deps.env, deps.platform, deps.homeDir);
  const api = pathApiFor(deps.platform, deps.workspaceDir);
  const preferred = api.join(deps.workspaceDir, ".opencode", "oc-studio.json");
  const root = api.join(deps.workspaceDir, "oc-studio.json");
  return !deps.existsSync(preferred) && deps.existsSync(root) ? root : preferred;
}

/** Without a `global` object the loader reads top-level settings; adding one would silence them. */
export function isFlatConfigDoc(doc: Record<string, unknown>): boolean {
  return doc.global === undefined && Object.keys(doc).some((key) => key !== "roles");
}

function effectiveConfigFor(deps: DoctorDeps) {
  const globalPath = studioConfigPath(deps, "global");
  const api = pathApiFor(deps.platform, globalPath);
  return loadConfig({
    workspaceDir: deps.workspaceDir,
    packageRoot: deps.packageRoot,
    userConfigDir: api.dirname(globalPath),
    pluginOptions: deps.pluginOptions,
  });
}

/** Raw roles of the file a write targets; the loader drops invalid values that a write must keep. */
function rawTargetRoles(deps: DoctorDeps, scope: DoctorScope): Record<string, unknown> {
  const targetPath = targetConfigPathFor(deps, scope);
  if (unsafeProjectTarget(deps, scope, targetPath)) return {};
  const loaded = readTargetDocument(deps, targetPath);
  return loaded.ok && isRecord(loaded.doc.roles) ? loaded.doc.roles : {};
}

function pluginConfig(deps: DoctorDeps): Record<string, unknown> {
  const options = isRecord(deps.pluginOptions) ? deps.pluginOptions : {};
  const wrapped = isRecord(options.config) && !isRecord(options.global) && !isRecord(options.roles);
  return wrapped ? (options.config as Record<string, unknown>) : options;
}

/** Layers that can sit above a written file, highest precedence first. */
function overridingLayers(deps: DoctorDeps): ConfigLayerRoles[] {
  const plugin = pluginConfig(deps);
  return [
    { name: "plugin options", roles: isRecord(plugin.roles) ? plugin.roles : {} },
    { name: "project", roles: rawTargetRoles(deps, "project") },
  ];
}

/** Names the layers that still override a written preset, and what would replace them. */
function overrideWarning(deps: DoctorDeps, resolved: readonly ResolvedPresetRole[]): string {
  const sources = driftSources(effectiveConfigFor(deps).config.roles, resolved, overridingLayers(deps));
  if (sources.size === 0) return "";
  const parts = [...sources].map(([name, roleIds]) => {
    const roles = roleIds.join(", ");
    if (name === "plugin options") return `plugin options (${roles}); edit them in your OpenCode config`;
    const layer = name === "project" ? `the project config ${studioConfigPath(deps, "project")}` : "the global config";
    return `${layer} (${roles}); rerun with scope: "${name}" to replace them`;
  });
  return ` Warning: another config layer still overrides the preset: ${parts.join("; ")}.`;
}

function labLayerName(deps: DoctorDeps): string {
  const definesLab = (doc: Record<string, unknown>): boolean =>
    (isRecord(doc.global) ? doc.global : doc).creativeLab !== undefined;
  if (definesLab(pluginConfig(deps))) return "plugin options";
  const path = studioConfigPath(deps, "project");
  if (unsafeProjectTarget(deps, "project", path)) return "global config";
  const project = readTargetDocument(deps, path);
  return project.ok && definesLab(project.doc) ? "project config" : "global config";
}

/** Names each model and Lab pool that still differs from the applied profile, with its layer. */
function outsideProfileWarning(
  deps: DoctorDeps,
  preset: OcStudioModelsPreset,
  applied: readonly ResolvedPresetRole[],
  lab: CreativeLabConfig | undefined,
): string {
  const effective = effectiveConfigFor(deps).config;
  const layers = overridingLayers(deps);
  const layerName = (roleId: string, field: "model" | "fallback"): string => {
    const layer = layers.find((entry) =>
      (entry.roles[roleId] as Record<string, unknown> | undefined)?.[field] !== undefined);
    if (!layer) return "global config";
    return layer.name === "project" ? "project config" : layer.name;
  };
  const outside: string[] = [];
  for (const { roleId, model, fallback } of applied) {
    const role = effective.roles[roleId];
    if (!role || role.disabled === true) continue;
    if (role.model && role.model !== model) {
      outside.push(`${roleId} model ${role.model} (${layerName(roleId, "model")})`);
    }
    const own = preset.roles[roleId]!;
    const allowed = fallback ? [fallback.model] : [own.model, own.fallback?.model];
    if (role.fallback && !allowed.includes(role.fallback.model)) {
      outside.push(`${roleId} fallback ${role.fallback.model} (${layerName(roleId, "fallback")})`);
    }
  }
  const pool = effective.global.creativeLab?.models;
  if (lab && pool && !isDeepStrictEqual(pool, lab.models)) {
    outside.push(`creativeLab ${pool.join(", ") || "(empty)"} (${labLayerName(deps)})`);
  }
  return outside.length > 0
    ? ` Warning: another config layer still overrides the profile: ${outside.join("; ")}.`
    : "";
}

/** The first profile whose catalog-resolved roles are exactly what is configured. */
function matchingProfile(
  deps: DoctorDeps,
  roles: ReturnType<typeof effectiveConfigFor>["config"]["roles"],
  catalog: readonly ModelInfoLike[],
): ModelProfileId | undefined {
  return MODEL_PROFILE_IDS.find((profileId) => {
    const profile = loadOcStudioModelProfile(deps, profileId);
    return profile !== undefined && Object.entries(profile.roles).every(([roleId, role]) => {
      const current = roles[roleId];
      if (current?.disabled === true) return true;
      const resolved = resolveProfileRole(roleId, role, catalog);
      return current !== undefined && resolved !== undefined && presetDifferences(current, resolved).length === 0;
    });
  });
}

/** Why an apply that writes nothing still leaves roles off the preset. */
function keptDriftNote(
  deps: DoctorDeps,
  preset: OcStudioModelsPreset,
  profileId: ModelProfileId | undefined,
  catalog: readonly ModelInfoLike[],
): string {
  const roles = effectiveConfigFor(deps).config.roles;
  const resolveRole = profileId ? resolveProfileRole : resolvePresetRole;
  const { differences } = classifyRoleModels(roles, preset, catalog, resolveRole);
  if (differences.length === 0) return "";
  const resolved = Object.entries(preset.roles)
    .map(([roleId, role]) => resolveRole(roleId, role, catalog))
    .filter((entry): entry is ResolvedPresetRole => entry !== undefined);
  const sources = driftSources(roles, resolved, overridingLayers(deps));
  const scope = sources.has("project") ? ' and scope: "project" (the project config overrides global)' : "";
  const options = sources.has("plugin options") ? " Values set in plugin options can only be changed in your OpenCode config." : "";
  return ` Nothing was changed: existing roles differ from the current preset (${differences.join("; ")}). ` +
    `To apply the preset, rerun with ${profileId ? `modelProfile: "${profileId}", ` : ""}overwriteModels: true${scope}.${options}`;
}

function acceptsPresetFallback(targetRole: unknown, effectiveFallback: unknown): boolean {
  // Any fallback, including `null` or a malformed one, is the user's choice.
  return effectiveFallback === undefined && !(isRecord(targetRole) && targetRole.fallback !== undefined);
}

function targetConfigPathFor(deps: DoctorDeps, scope: DoctorScope): string {
  return studioConfigPath(deps, scope === "project" ? "project" : "global");
}

function baseItem(deps: DoctorDeps, scope: DoctorScope): DoctorItem {
  return {
    id: MODEL_TARGET,
    target: MODEL_TARGET,
    title: doctorTargetTitle(MODEL_TARGET),
    status: "ok",
    summary: NO_OVERRIDES_SUMMARY,
    fixable: false,
    path: targetConfigPathFor(deps, scope),
  };
}

/** Probes whether catalog-verified recommended role model presets can be suggested. */
export async function probeOcStudioModels(
  deps: DoctorDeps,
  scope: DoctorScope = "all",
): Promise<DoctorItem> {
  const base = baseItem(deps, scope);
  const preset = loadOcStudioModelsPreset(deps);
  const effective = effectiveConfigFor(deps);
  const catalog = await loadLiveCatalog(deps).catch(() => []);
  const { missing, differences } = classifyRoleModels(effective.config.roles, preset, catalog);
  // A deliberately applied profile is not drift from the Go preset.
  const profile = differences.length > 0 && missing.length === 0
    ? matchingProfile(deps, effective.config.roles, catalog)
    : undefined;
  if (profile) {
    return { ...base, summary: ALL_ASSIGNED_SUMMARY, hint: `Role models match model profile "${profile}".` };
  }
  const unconfigured = Object.entries(preset?.roles ?? {}).filter(
    ([roleId]) => !hasExplicitModel(effective.config.roles[roleId]?.model),
  );
  const matched = unconfigured
    .map(([roleId, role]) => resolvePresetRole(roleId, role, catalog))
    .filter((entry): entry is ResolvedPresetRole => entry !== undefined);
  const sources = differences.length > 0
    ? driftSources(
      effective.config.roles,
      Object.entries(preset?.roles ?? {})
        .map(([roleId, role]) => resolvePresetRole(roleId, role, catalog))
        .filter((entry): entry is ResolvedPresetRole => entry !== undefined),
      overridingLayers(deps),
    )
    : undefined;
  const replaceScope = sources?.has("project") ? "project" : sources?.has("global") ? "global" : undefined;
  const advice = [
    ...(replaceScope
      ? [`To replace them, call oc_doctor_apply with targets: ["oc-studio-models"], overwriteModels: true and scope: "${replaceScope}".`]
      : []),
    ...(sources?.has("plugin options")
      ? ["Values set in plugin options can only be changed in your OpenCode config."]
      : []),
  ];
  const note = differences.length > 0
    ? `Role configuration differs from current preset: ${differences.join("; ")}. ${advice.join(" ")}`
    : undefined;
  const replacement = replaceScope ? { replaceable: true, replaceScope } as const : {};
  const missingSummary = missing.length > 0
    ? `Configured model(s) not in the live catalog: ${missing.map((entry) => `${entry.roleId} (${entry.model})`).join(", ")}.`
    : undefined;
  if (!preset || matched.length === 0) {
    const assigned = Object.keys(preset?.roles ?? {}).length > 0 && unconfigured.length === 0;
    if (missingSummary) {
      return {
        ...base,
        ...replacement,
        status: "warning",
        summary: missingSummary,
        hint: note ?? "Pick an available model for these roles in oc-studio.json.",
      };
    }
    if (!assigned) return { ...base, hint: NO_OVERRIDES_HINT };
    return { ...base, ...replacement, summary: ALL_ASSIGNED_SUMMARY, ...(note ? { hint: note } : {}) };
  }
  const lab = effective.config.global.creativeLab === undefined
    ? resolvePresetCreativeLab(preset.creativeLab, catalog)
    : undefined;
  const targetRoles = rawTargetRoles(deps, scope);
  const describe = ({ fallback, ...entry }: ResolvedPresetRole): string =>
    formatPresetRole(
      fallback && acceptsPresetFallback(targetRoles[entry.roleId], effective.config.roles[entry.roleId]?.fallback)
        ? { ...entry, fallback }
        : entry,
    );
  return {
    ...base,
    status: "warning",
    fixable: true,
    ...replacement,
    summary: [
      `Recommended role model presets are available for ${matched.length} unconfigured role(s): ${matched.map((entry) => entry.roleId).join(", ")}.`,
      ...(missingSummary ? [missingSummary] : []),
    ].join(" "),
    detail: [
      ...matched.map(describe),
      ...(lab ? [`creativeLab -> ${lab.models!.join(", ")}`] : []),
    ].join("\n"),
    hint: note ? `${PRESET_HINT} ${note}` : PRESET_HINT,
  };
}

function failedModelAction(message: string, errorCode: DoctorErrorCode): DoctorApplyAction {
  return { target: MODEL_TARGET, status: "failed", message, errorCode };
}

function isSymlink(candidatePath: string): boolean {
  try {
    return lstatSync(candidatePath).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Refuses a project target reached through a symlink, including one that stays inside the workspace. */
export function unsafeProjectTarget(
  deps: DoctorDeps,
  scope: DoctorScope,
  targetPath: string,
): DoctorApplyAction | undefined {
  if (scope !== "project") return undefined;
  const directory = pathApiFor(deps.platform, deps.workspaceDir).dirname(targetPath);
  if (
    !isSymlink(directory) &&
    !isSymlink(targetPath) &&
    isProjectConfigPathConfined(deps, targetPath)
  ) {
    return undefined;
  }
  return failedModelAction(
    `config-io-error: refusing to use a symlinked or out-of-workspace project config path: ${targetPath}.`,
    "config-io-error",
  );
}

type TargetDocumentResult =
  | { ok: true; doc: Record<string, unknown> }
  | { ok: false; action: DoctorApplyAction };

export function readTargetDocument(deps: DoctorDeps, targetPath: string): TargetDocumentResult {
  let exists = false;
  try {
    exists = deps.existsSync(targetPath);
  } catch {
    exists = false;
  }
  if (!exists) return { ok: true, doc: {} };
  let text: string | undefined;
  try {
    text = deps.readText(targetPath);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      action: failedModelAction(
        `config-io-error: unable to read ${targetPath}: ${detail}`,
        "config-io-error",
      ),
    };
  }
  if (text === undefined) {
    return {
      ok: false,
      action: failedModelAction(
        `config-io-error: unable to read ${targetPath}.`,
        "config-io-error",
      ),
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, "")) as unknown;
  } catch {
    // Parser messages quote the input, so they are never forwarded.
    return {
      ok: false,
      action: failedModelAction(
        `config-invalid: existing oc-studio.json at ${targetPath} is not valid JSON.`,
        "config-invalid",
      ),
    };
  }
  if (!isRecord(parsed)) {
    return {
      ok: false,
      action: failedModelAction(
        `config-invalid: existing oc-studio.json at ${targetPath} must be a JSON object.`,
        "config-invalid",
      ),
    };
  }
  if (parsed.global !== undefined && !isRecord(parsed.global)) {
    return {
      ok: false,
      action: failedModelAction(
        `config-invalid: "global" in ${targetPath} must be an object.`,
        "config-invalid",
      ),
    };
  }
  if (parsed.roles !== undefined && !isRecord(parsed.roles)) {
    return {
      ok: false,
      action: failedModelAction(
        `config-invalid: "roles" in ${targetPath} must be an object.`,
        "config-invalid",
      ),
    };
  }
  return { ok: true, doc: parsed };
}

const GEMINI_NOTE =
  " Note: the Google AI Ultra pilot is for personal use (declared end 2027-01-09); avoid confidential or commercial client work until commercial eligibility is confirmed.";

const OPENAI_NOTE =
  ' Note: the live catalog cannot tell ChatGPT Plus ("Sign in with ChatGPT") from a metered OpenAI API key; confirm the openai provider uses ChatGPT sign-in, not a billed API key.';

function subscriptionNotes(profileId: ModelProfileId): string {
  return `${profileId.includes("openai") ? OPENAI_NOTE : ""}${profileId.includes("gemini") ? GEMINI_NOTE : ""}`;
}

/** What a profile apply could not take from the profile, for the roles in `entries`. */
function profileNotes(
  profileId: ModelProfileId,
  entries: ReadonlyArray<[string, OcStudioModelsPresetRole]>,
  catalog: readonly ModelInfoLike[],
): string {
  const temporary: string[] = [];
  const missing: string[] = [];
  for (const [roleId, role] of entries) {
    const resolved = resolveProfileRole(roleId, role, catalog);
    if (!resolved) missing.push(`${roleId} (${role.model}, ${role.fallback?.model})`);
    else if (resolved.temporary) temporary.push(`${roleId} (${role.model} unavailable, using ${resolved.model})`);
  }
  return [
    temporary.length > 0 ? ` Temporary fallback in use: ${temporary.join("; ")}.` : "",
    missing.length > 0
      ? ` Not in the live catalog, existing settings kept: ${missing.join("; ")}.`
      : "",
    subscriptionNotes(profileId),
  ].join("");
}

/** Applies catalog-verified recommended role model presets to the target config file. */
export async function applyOcStudioModels(
  deps: DoctorDeps,
  scope: DoctorScope = "all",
  options: { overwriteModels?: boolean; modelProfile?: ModelProfileId } = {},
): Promise<DoctorApplyAction> {
  const targetPath = targetConfigPathFor(deps, scope);
  const refused = unsafeProjectTarget(deps, scope, targetPath);
  if (refused) return refused;
  // Loaded first so that nothing is awaited between reading the file and replacing it.
  const catalog: CatalogResult = await loadLiveCatalog(deps).then(
    (models) => ({ models }),
    (error: unknown) => ({ error }),
  );
  try {
    return await withConfigWriteLock(targetPath, () => mergeStudioModels(deps, scope, options, targetPath, catalog));
  } catch (error) {
    if (error instanceof ConfigLockTimeoutError) {
      return failedModelAction(`config-io-error: ${error.message}`, "config-io-error");
    }
    throw error;
  }
}

type CatalogResult = { models: ModelInfoLike[] } | { error: unknown };

/** Synchronous from read to rename. */
function mergeStudioModels(
  deps: DoctorDeps,
  scope: DoctorScope,
  options: { overwriteModels?: boolean; modelProfile?: ModelProfileId },
  targetPath: string,
  loadedCatalog: CatalogResult,
): DoctorApplyAction {
  const overwrite = options.overwriteModels === true;
  const profileId = options.modelProfile;
  const target = MODEL_TARGET;
  const refused = unsafeProjectTarget(deps, scope, targetPath);
  if (refused) return refused;
  const loaded = readTargetDocument(deps, targetPath);
  if (!loaded.ok) return loaded.action;
  const preset = profileId ? loadOcStudioModelProfile(deps, profileId) : loadOcStudioModelsPreset(deps);
  if (!preset || Object.keys(preset.roles).length === 0) {
    return failedModelAction(
      profileId
        ? `not-found: unable to load model profile "${profileId}" from examples/${MODEL_PROFILES_FILE}.`
        : "Unable to load the role model preset from examples/oc-studio.opencode-go.json.",
      "not-found",
    );
  }
  const effective = effectiveConfigFor(deps);
  const targetRoles = isRecord(loaded.doc.roles) ? loaded.doc.roles : {};
  const unconfigured = Object.entries(preset.roles).filter(([roleId]) => {
    const targetRole = targetRoles[roleId];
    if (isRecord(targetRole) && hasExplicitModel(targetRole.model)) return false;
    return !hasExplicitModel(effective.config.roles[roleId]?.model);
  });
  const alreadyAssigned: DoctorApplyAction = {
    target,
    status: "already_ok",
    message: `All agency roles already have explicit model assignments in ${targetPath}.`,
  };
  if (!overwrite && unconfigured.length === 0) {
    const caveats = profileId ? subscriptionNotes(profileId) : "";
    const note = keptDriftNote(deps, preset, profileId, "models" in loadedCatalog ? loadedCatalog.models : []);
    return { ...alreadyAssigned, message: `${alreadyAssigned.message}${note}${caveats}` };
  }
  if ("error" in loadedCatalog) throw loadedCatalog.error;
  const catalog = loadedCatalog.models;
  const resolveRole = profileId ? resolveProfileRole : resolvePresetRole;
  const resolve = (entries: typeof unconfigured) => entries
    .map(([roleId, role]) => resolveRole(roleId, role, catalog))
    .filter((entry): entry is ResolvedPresetRole => entry !== undefined);
  const considered = (overwrite ? Object.entries(preset.roles) : unconfigured).filter(([roleId]) => {
    const own = targetRoles[roleId];
    return !(isRecord(own) && own.disabled === true) && effective.config.roles[roleId]?.disabled !== true;
  });
  const notes = profileId ? profileNotes(profileId, considered, catalog) : "";
  if (profileId && resolve(Object.entries(preset.roles)).length === 0) {
    return failedModelAction(
      `not-found: no role of model profile "${profileId}" has its primary or fallback model in the live catalog; no file was written.${notes}`,
      "not-found",
    );
  }
  const changes: string[] = [];
  const replaced = new Set<string>();
  const lowerRoles = profileId && overwrite && scope === "project" ? rawTargetRoles(deps, "global") : {};
  /** A lower layer's fallback from outside the profile, which would apply when this file sets none. */
  const inheritedOutside = (match: ResolvedPresetRole): string | undefined => {
    const lower = lowerRoles[match.roleId];
    const model = isRecord(lower) && isRecord(lower.fallback) ? lower.fallback.model : undefined;
    const own = preset.roles[match.roleId]!;
    return !match.fallback && typeof model === "string" && model !== own.model && model !== own.fallback?.model
      ? model
      : undefined;
  };
  // Built-in roles always have an effective effort, so only the user's own layers count here.
  const effortLayers = profileId
    ? [...overridingLayers(deps).map((layer) => layer.roles), rawTargetRoles(deps, "global")]
    : [];
  const effortSet = (roleId: string): boolean =>
    effortLayers.some((roles) => {
      const role = roles[roleId];
      return isRecord(role) && isEffortMode(role.defaultEffort);
    });
  const blocked: string[] = [];
  const matched = resolve(overwrite ? Object.entries(preset.roles) : unconfigured).filter((match) => {
    if (!overwrite) return true;
    const own = isRecord(targetRoles[match.roleId]) ? (targetRoles[match.roleId] as Record<string, unknown>) : {};
    const other = effective.config.roles[match.roleId];
    if (own.disabled === true || other?.disabled === true) return false;
    const differences = presetDifferences({
      model: own.model ?? other?.model,
      variantsByEffort: own.variantsByEffort ?? other?.variantsByEffort,
      fallback: own.fallback !== undefined ? own.fallback : other?.fallback,
    }, match);
    // A profile leaves no model outside itself, so a fallback it cannot offer is removed.
    const stale = profileId !== undefined && !match.fallback && isRecord(own.fallback);
    if (stale) differences.push(`${match.roleId} fallback removed`);
    const leak = own.fallback === null ? undefined : inheritedOutside(match);
    if (leak) differences.push(`${match.roleId} fallback ${leak} -> disabled`);
    if (differences.length === 0) return false;
    // Nothing to write when this file already holds the preset and only another layer differs.
    const fallback = own.fallback === undefined && other?.fallback === null ? null : own.fallback;
    if (!stale && !leak && presetDifferences({ ...own, fallback }, match).length === 0) return false;
    changes.push(...differences);
    if (unconfigured.every(([roleId]) => roleId !== match.roleId)) replaced.add(match.roleId);
    return true;
  });
  const available = overwrite ? resolve(Object.entries(preset.roles)) : [];
  const flat = isFlatConfigDoc(loaded.doc);
  const targetGlobal = flat ? loaded.doc : loaded.doc.global;
  const targetLab = isRecord(targetGlobal) ? targetGlobal.creativeLab : undefined;
  // An explicitly chosen profile replaces the Lab; otherwise one defined anywhere, even empty, stays.
  const replaceLab = profileId !== undefined && overwrite;
  const lab = replaceLab || (effective.config.global.creativeLab === undefined && targetLab === undefined)
    ? resolvePresetCreativeLab(preset.creativeLab, catalog)
    : undefined;
  const labReplaced = replaceLab && lab !== undefined && !isDeepStrictEqual(targetLab, lab);
  const labGap = replaceLab && !lab
    ? " Creative Lab was left unchanged: fewer than two of the profile's Lab models are in the live catalog."
    : "";
  const named = profileId ? `model profile "${profileId}"` : "role model presets";
  const outsideWarning = (roles: readonly ResolvedPresetRole[]): string =>
    profileId ? outsideProfileWarning(deps, preset, roles, replaceLab ? lab : undefined) : "";
  if (matched.length === 0 && !labReplaced && available.length > 0) {
    const warning = `${overrideWarning(deps, available)}${outsideWarning(available)}`;
    const message = warning
      ? `${targetPath} already holds the preset values; nothing was written.${warning}`
      : alreadyAssigned.message;
    return { ...alreadyAssigned, message: profileId ? `${message} Checked ${named}.${labGap}${notes}` : message };
  }
  if (matched.length === 0 && !labReplaced) {
    return failedModelAction(
      `not-found: none of the preset models are available in the active OpenCode catalog; no file was written. See examples/oc-studio.example.json for manual role model configuration.${notes}`,
      "not-found",
    );
  }
  // A profile writes no global settings: a project file's would outrank the user's global ones.
  const seed = profileId ? undefined : preset.global;
  // A flat file takes the preset settings it lacks at top level instead of a `global` object.
  const nextDoc: Record<string, unknown> = flat ? { ...seed, ...loaded.doc } : { ...loaded.doc };
  if (!flat && !isRecord(nextDoc.global) && seed) {
    nextDoc.global = { ...seed };
  }
  if (labReplaced) changes.push(`creativeLab -> ${lab!.models!.join(", ")}`);
  if (lab && flat) nextDoc.creativeLab = lab;
  else if (lab) nextDoc.global = { ...(isRecord(nextDoc.global) ? nextDoc.global : {}), creativeLab: lab };
  const nextRoles: Record<string, unknown> = { ...targetRoles };
  const applied: string[] = [];
  for (const match of matched) {
    const existing = isRecord(nextRoles[match.roleId])
      ? (nextRoles[match.roleId] as Record<string, unknown>)
      : {};
    const nextRole: Record<string, unknown> = { ...existing, model: match.model };
    if (!replaced.has(match.roleId) && existing.defaultEffort === undefined && !effortSet(match.roleId)) {
      nextRole.defaultEffort = match.defaultEffort;
    }
    if (overwrite) {
      // Variants belong to a model, so they are replaced together with it.
      if (match.variantsByEffort) nextRole.variantsByEffort = match.variantsByEffort;
      else delete nextRole.variantsByEffort;
      const disabled = existing.fallback === null || effective.config.roles[match.roleId]?.fallback === null;
      if (match.fallback && !disabled) nextRole.fallback = match.fallback;
      else if (profileId && !disabled) delete nextRole.fallback;
      const leak = disabled ? undefined : inheritedOutside(match);
      if (leak) {
        nextRole.fallback = null;
        blocked.push(`${match.roleId} (${leak})`);
      }
    } else {
      if (existing.variantsByEffort === undefined && match.variantsByEffort) {
        nextRole.variantsByEffort = match.variantsByEffort;
      }
      if (match.fallback && acceptsPresetFallback(existing, effective.config.roles[match.roleId]?.fallback)) {
        nextRole.fallback = match.fallback;
      }
    }
    nextRoles[match.roleId] = nextRole;
    applied.push(match.roleId);
  }
  nextDoc.roles = nextRoles;
  // Checked again right before the write, as the path can be swapped by another process.
  const swapped = unsafeProjectTarget(deps, scope, targetPath);
  if (swapped) return swapped;
  try {
    writeFileAtomicSync(targetPath, `${JSON.stringify(nextDoc, null, 2)}\n`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return failedModelAction(
      `config-io-error: unable to write ${targetPath}: ${detail}`,
      "config-io-error",
    );
  }
  let message = `Applied ${named} to ${targetPath} for ${(applied.length > 0 ? applied : ["creativeLab"]).join(", ")}.`;
  if (overwrite) message += ` Changes: ${changes.join("; ")}.${overrideWarning(deps, available)}`;
  if (blocked.length > 0) {
    message += ` Set fallback: null so an inherited model outside the profile cannot run: ${blocked.join("; ")}. Remove that key to let a later apply restore a fallback.`;
  }
  message += outsideWarning(overwrite ? available : matched);
  return { target, status: "fixed", message: `${message}${labGap}${notes}` };
}
