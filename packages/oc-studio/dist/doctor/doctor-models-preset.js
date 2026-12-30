/** Loads the bundled role model preset and narrows it to what the live catalog offers. */
import { isEffortMode } from "../config.js";
import { normalizeCreativeLabConfig } from "../creative-lab-config.js";
import { DEFAULT_ROLES } from "../default-roles.js";
import { MODEL_REF, normalizeFallback, normalizeVariantsByEffort } from "../model-config.js";
import { getAvailableVariantIds, loadModelCatalog, parseModelRef, } from "../variants.js";
import { pathApiFor } from "./doctor-path.js";
const EFFORT_TIERS = ["low", "balanced", "deep"];
/** A council needs at least two models to compare. */
const MIN_COUNCIL_MODELS = 2;
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonEmptyString(value) {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
function parsePresetRole(roleId, raw) {
    if (!isRecord(raw))
        return undefined;
    const model = nonEmptyString(raw.model);
    if (model === undefined)
        return undefined;
    const variantsByEffort = normalizeVariantsByEffort(raw.variantsByEffort);
    const fallback = normalizeFallback(raw.fallback, undefined, [], roleId);
    return {
        model,
        defaultEffort: isEffortMode(raw.defaultEffort) ? raw.defaultEffort : "balanced",
        ...(variantsByEffort && Object.keys(variantsByEffort).length > 0 ? { variantsByEffort } : {}),
        ...(fallback ? { fallback } : {}),
    };
}
/** Loads the recommended preset declaratively from the package examples directory. */
export function loadOcStudioModelsPreset(deps) {
    const api = pathApiFor(deps.platform, deps.packageRoot);
    let parsed;
    try {
        const text = deps.readText(api.join(deps.packageRoot, "examples", "oc-studio.opencode-go.json"));
        if (text === undefined)
            return undefined;
        parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
    }
    catch {
        return undefined;
    }
    if (!isRecord(parsed) || !isRecord(parsed.roles))
        return undefined;
    const roles = {};
    for (const [roleId, rawRole] of Object.entries(parsed.roles)) {
        const role = parsePresetRole(roleId, rawRole);
        if (role)
            roles[roleId] = role;
    }
    if (!isRecord(parsed.global))
        return { roles };
    const { creativeLab, ...global } = parsed.global;
    return {
        global,
        ...(creativeLab !== undefined ? { creativeLab: normalizeCreativeLabConfig(creativeLab) } : {}),
        roles,
    };
}
/** Subscription profiles of `examples/role-model-profiles.md`, the only source of their tables. */
export const MODEL_PROFILE_IDS = [
    "go", "claude", "openai", "gemini",
    "go-claude", "go-openai", "go-gemini", "claude-openai", "claude-gemini", "openai-gemini",
    "go-claude-openai", "go-claude-gemini", "go-openai-gemini", "claude-openai-gemini",
    "go-claude-openai-gemini",
];
export const MODEL_PROFILES_FILE = "role-model-profiles.md";
const MAX_PROFILES_CHARS = 256 * 1024;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const EFFORT_HEADER = "| Route | Catalog efforts | Low | Balanced | Deep |";
const PROFILE_HEADER = "| Role | Primary model | Single fallback |";
const LAB_PREFIX = "**Creative Lab:**";
/** The one role exception the reference states in prose, below its effort table. */
export const ROLE_EFFORT_EXCEPTIONS = new Map([
    ["copywriter opencode-go/muse-ember-1.1", { low: "low", balanced: "medium", deep: "high" }],
]);
/** Lines between two headings; empty unless both are present. */
function section(lines, from, to) {
    const start = lines.findIndex((line) => line.startsWith(from));
    const end = lines.findIndex((line, index) => index > start && line.startsWith(to));
    return start < 0 || end < 0 ? [] : lines.slice(start + 1, end);
}
/** Cells of the rows under `header`, skipping the separator row. */
function tableRows(lines, header) {
    const start = lines.indexOf(header);
    if (start < 0)
        return [];
    const rows = [];
    for (let index = start + 2; index < lines.length && lines[index].startsWith("|"); index += 1) {
        rows.push(lines[index].split("|").slice(1, -1).map((cell) => cell.trim()));
    }
    return rows;
}
function codeSpan(cell) {
    const inner = cell?.startsWith("`") && cell.endsWith("`") ? cell.slice(1, -1) : "";
    return inner && !inner.includes("`") ? inner : undefined;
}
function profileModelRef(value) {
    if (!value || !MODEL_REF.test(value) || value.includes("#"))
        return undefined;
    return value.split("/").some((part) => RESERVED_KEYS.has(part)) ? undefined : value;
}
function effortTable(lines) {
    const table = new Map();
    for (const cells of tableRows(section(lines, "## 4.", "## 5."), EFFORT_HEADER)) {
        const model = profileModelRef(codeSpan(cells[0]));
        const [low, balanced, deep] = cells.slice(2).map(codeSpan);
        if (model && low && balanced && deep)
            table.set(model, { low, balanced, deep });
    }
    return table;
}
function readProfileLines(deps) {
    const api = pathApiFor(deps.platform, deps.packageRoot);
    let text;
    try {
        text = deps.readText(api.join(deps.packageRoot, "examples", MODEL_PROFILES_FILE));
    }
    catch {
        return undefined;
    }
    if (text === undefined || text.length > MAX_PROFILES_CHARS)
        return undefined;
    return text.split("\n").map((line) => line.trim());
}
/** The reference's effort mapping for a role on a model, limited to what the catalog entry offers. */
export function documentedVariants(deps, roleId, model, modelInfo) {
    const variants = ROLE_EFFORT_EXCEPTIONS.get(`${roleId} ${model}`)
        ?? effortTable(readProfileLines(deps) ?? []).get(model);
    return filterVariants(variants, modelInfo);
}
/** One profile of the reference in preset form; undefined when anything about it is unexpected. */
export function loadOcStudioModelProfile(deps, profileId) {
    if (!MODEL_PROFILE_IDS.includes(profileId))
        return undefined;
    const lines = readProfileLines(deps);
    if (!lines)
        return undefined;
    const profiles = section(lines, "## 3.", "## 4.");
    const start = profiles.findIndex((line) => line.startsWith("### 3.") && line.endsWith(` \`${profileId}\``));
    if (start < 0)
        return undefined;
    const end = profiles.findIndex((line, index) => index > start && line.startsWith("### "));
    const profile = profiles.slice(start + 1, end < 0 ? undefined : end);
    const efforts = effortTable(lines);
    const roles = new Map();
    for (const cells of tableRows(profile, PROFILE_HEADER)) {
        const [roleId, model, fallback] = cells.map(codeSpan);
        if (!roleId || !Object.hasOwn(DEFAULT_ROLES, roleId) || roles.has(roleId))
            return undefined;
        const tiers = (ref) => {
            const valid = profileModelRef(ref);
            const variantsByEffort = valid && (ROLE_EFFORT_EXCEPTIONS.get(`${roleId} ${valid}`) ?? efforts.get(valid));
            return variantsByEffort ? { model: valid, variantsByEffort: { ...variantsByEffort } } : undefined;
        };
        const primary = tiers(model);
        const backup = tiers(fallback);
        if (!primary || !backup || primary.model === backup.model)
            return undefined;
        roles.set(roleId, { ...primary, defaultEffort: "balanced", fallback: backup });
    }
    if (roles.size !== Object.keys(DEFAULT_ROLES).length)
        return undefined;
    const labLine = profile.find((line) => line.startsWith(LAB_PREFIX)) ?? "";
    const models = [...labLine.matchAll(/`([^`]*)`/g)].map((match) => profileModelRef(match[1]) ?? "");
    if (models.length < MIN_COUNCIL_MODELS || models.some((model) => !efforts.has(model)))
        return undefined;
    return {
        global: { defaultEffort: "auto", directorId: "creative-director" },
        creativeLab: {
            models,
            variantsByModel: Object.fromEntries(models.map((model) => [model, { ...efforts.get(model) }])),
        },
        roles: Object.fromEntries(roles),
    };
}
export async function loadLiveCatalog(deps) {
    if (typeof deps.listModels !== "function")
        return [];
    return loadModelCatalog({ list: () => deps.listModels() });
}
function catalogIdentity(entry) {
    const rawId = nonEmptyString(entry.modelID) ??
        nonEmptyString(entry.id);
    if (rawId === undefined)
        return undefined;
    const parsed = rawId.includes("/") ? parseModelRef(rawId) : undefined;
    const modelID = parsed?.modelID ?? rawId;
    const providerID = nonEmptyString(entry.providerID) ?? parsed?.providerID ?? "";
    return { modelID, providerID };
}
function catalogCandidates(catalog, ref) {
    const wantedModel = ref.modelID.trim();
    const wantedProvider = ref.providerID.trim().toLowerCase();
    return catalog.filter((entry) => {
        const identity = catalogIdentity(entry);
        if (!identity)
            return false;
        // Some providers use slashes inside the model id, so the unsplit id matches too.
        const ids = [identity.modelID, nonEmptyString(entry.modelID), nonEmptyString(entry.id)];
        if (!ids.includes(wantedModel))
            return false;
        const provider = identity.providerID.trim().toLowerCase();
        return (provider.length === 0 ||
            wantedProvider.length === 0 ||
            provider === wantedProvider);
    });
}
/** False only when the reference is readable and no catalog entry offers it. */
export function catalogOffers(catalog, model) {
    const ref = parseModelRef(model);
    return !ref || catalogCandidates(catalog, ref).length > 0;
}
function findCatalogModel(catalog, ref) {
    const wantedProvider = ref.providerID.trim().toLowerCase();
    const candidates = catalogCandidates(catalog, ref);
    if (candidates.length === 0)
        return undefined;
    if (wantedProvider.length > 0) {
        const exact = candidates.find((entry) => {
            const provider = (catalogIdentity(entry)?.providerID ?? "").trim().toLowerCase();
            return provider === wantedProvider;
        });
        if (exact)
            return exact;
    }
    return candidates.length === 1 ? candidates[0] : undefined;
}
/** Fallbacks and council models must be offered by exactly the named provider. */
function findExactModel(catalog, model) {
    const ref = parseModelRef(model);
    if (!ref?.providerID)
        return undefined;
    return catalog.find((entry) => {
        const identity = catalogIdentity(entry);
        return identity?.modelID === ref.modelID
            && identity.providerID.toLowerCase() === ref.providerID.toLowerCase();
    });
}
function filterVariants(variants, modelInfo) {
    if (!variants)
        return undefined;
    const available = getAvailableVariantIds(modelInfo);
    const filtered = {};
    for (const tier of EFFORT_TIERS) {
        const candidate = nonEmptyString(variants[tier]);
        if (candidate !== undefined && available.includes(candidate))
            filtered[tier] = candidate;
    }
    return Object.keys(filtered).length > 0 ? filtered : undefined;
}
function resolveFallback(fallback, catalog) {
    if (!fallback)
        return undefined;
    const modelInfo = findExactModel(catalog, fallback.model);
    if (!modelInfo)
        return undefined;
    const variantsByEffort = filterVariants(fallback.variantsByEffort, modelInfo);
    return { model: fallback.model, ...(variantsByEffort ? { variantsByEffort } : {}) };
}
/** Undefined when the primary is unavailable; a fallback never stands in for it. */
export function resolvePresetRole(roleId, role, catalog) {
    const ref = parseModelRef(role.model);
    if (!ref || ref.providerID.length === 0 || ref.modelID.length === 0)
        return undefined;
    const modelInfo = findCatalogModel(catalog, ref);
    if (!modelInfo)
        return undefined;
    const variantsByEffort = filterVariants(role.variantsByEffort, modelInfo);
    const fallback = resolveFallback(role.fallback, catalog);
    return {
        roleId,
        model: role.model,
        defaultEffort: role.defaultEffort,
        ...(variantsByEffort ? { variantsByEffort } : {}),
        ...(fallback ? { fallback } : {}),
    };
}
/**
 * A profile role on exactly the named providers. Without its primary the single fallback stands
 * in, with no further fallback; undefined when neither is offered.
 */
export function resolveProfileRole(roleId, role, catalog) {
    const primary = resolveFallback({ model: role.model, variantsByEffort: role.variantsByEffort }, catalog);
    const backup = resolveFallback(role.fallback, catalog);
    const chosen = primary ?? backup;
    if (!chosen)
        return undefined;
    return {
        roleId,
        ...chosen,
        defaultEffort: role.defaultEffort,
        ...(primary && backup ? { fallback: backup } : {}),
        temporary: !primary,
    };
}
export function resolvePresetCreativeLab(lab, catalog) {
    const models = (lab?.models ?? []).filter((model) => findExactModel(catalog, model));
    if (models.length < MIN_COUNCIL_MODELS)
        return undefined;
    const entries = models.flatMap((model) => {
        const key = model.split("#")[0].toLowerCase();
        const variants = filterVariants(lab?.variantsByModel?.[key], findExactModel(catalog, model));
        return variants ? [[key, variants]] : [];
    });
    return { models, ...(entries.length > 0 ? { variantsByModel: Object.fromEntries(entries) } : {}) };
}
function formatVariants(variants) {
    const parts = EFFORT_TIERS.filter((tier) => nonEmptyString(variants?.[tier]) !== undefined).map((tier) => `${tier}=${variants[tier]}`);
    return parts.length > 0 ? parts.join(", ") : "no effort variants";
}
export function formatPresetRole(entry) {
    const fallback = entry.fallback
        ? `; fallback ${entry.fallback.model} (${formatVariants(entry.fallback.variantsByEffort)})`
        : "";
    return `${entry.roleId} -> ${entry.model} (${formatVariants(entry.variantsByEffort)})${fallback}`;
}
//# sourceMappingURL=doctor-models-preset.js.map