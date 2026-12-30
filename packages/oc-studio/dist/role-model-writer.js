/** Lists selectable models and writes one role's model into the config layer that takes effect. */
import { isDeepStrictEqual } from "node:util";
import { loadConfig } from "./config.js";
import { CREATIVE_LAB_SEAT_ID } from "./creative-lab-config.js";
import { DEFAULT_ROLES } from "./default-roles.js";
import { CONFIG_LOCK_WAIT_MS, withConfigWriteLock } from "./doctor/config-write-lock.js";
import { writeFileAtomicSync } from "./doctor/doctor-config-patch.js";
import { documentedVariants } from "./doctor/doctor-models-preset.js";
import { readTargetDocument, studioConfigPath, unsafeProjectTarget } from "./doctor/doctor-models.js";
import { pathApiFor } from "./doctor/doctor-path.js";
import { createDoctorDeps } from "./doctor/doctor-types.js";
import { MODEL_REF } from "./model-config.js";
import { parseModelRef } from "./variants.js";
export const MAX_LISTED_MODELS = 500;
const CATALOG_TIMEOUT_MS = 15_000;
const LIVE_APPLY_TIMEOUT_MS = 10_000;
const MAX_SNAPSHOTS = 64;
const MAX_MODEL_LENGTH = 256;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const PINNED_ERROR = "This role's model is pinned in OpenCode plugin options; edit your OpenCode config to change it.";
export function createRoleModelState() {
    return { snapshots: new Map(), reloadFailed: false, turn: Promise.resolve() };
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}
function withDeadline(promise, ms, message) {
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}
function isSafeModelRef(value) {
    return value.length <= MAX_MODEL_LENGTH && MODEL_REF.test(value) && !value.includes("#") &&
        !value.split("/").some((part) => RESERVED_KEYS.has(part) || part === "." || part === "..");
}
/** Every catalog entry that `setRoleModel` would accept, deduplicated and sorted. */
export function toModelOptions(catalog) {
    const options = new Map();
    for (const entry of catalog) {
        const rawId = entry.id ?? entry.modelID;
        if (typeof rawId !== "string")
            continue;
        const parsed = entry.providerID ? undefined : parseModelRef(rawId);
        const providerID = entry.providerID ?? parsed?.providerID ?? "";
        const modelID = parsed?.modelID ?? rawId;
        const id = `${providerID}/${modelID}`;
        if (providerID.includes("/") || !isSafeModelRef(id) || options.has(id))
            continue;
        const name = entry.name;
        options.set(id, { id, providerID, modelID, ...(typeof name === "string" && name ? { name } : {}) });
    }
    const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return [...options.values()].sort((a, b) => compare(a.providerID, b.providerID) || compare(a.modelID, b.modelID));
}
function roleEntry(doc, roleId) {
    const role = isRecord(doc.roles) && Object.hasOwn(doc.roles, roleId) ? doc.roles[roleId] : undefined;
    return isRecord(role) ? role : {};
}
/** Whether a layer's `model` would override the layers below it. */
function definesModel(role) {
    return role.model === null || (typeof role.model === "string" && role.model.trim().length > 0);
}
function pinnedInPluginOptions(pluginOptions, roleId) {
    if (!isRecord(pluginOptions))
        return false;
    const wrapped = isRecord(pluginOptions.config) && !isRecord(pluginOptions.global) && !isRecord(pluginOptions.roles);
    return definesModel(roleEntry(wrapped ? pluginOptions.config : pluginOptions, roleId));
}
function depsFor(options, workspaceDir) {
    return createDoctorDeps({
        workspaceDir,
        ...(options.packageRoot ? { packageRoot: options.packageRoot } : {}),
    });
}
/** Reads the layers from disk and picks the file whose value would take effect; throws to refuse. */
function planWrite(options, roleId) {
    const live = depsFor(options, options.workspaceDir);
    const globalPath = studioConfigPath(live, "global");
    const effective = loadConfig({
        workspaceDir: options.workspaceDir,
        packageRoot: live.packageRoot,
        userConfigDir: pathApiFor(live.platform, globalPath).dirname(globalPath),
        pluginOptions: options.pluginOptions,
    }).config;
    if (RESERVED_KEYS.has(roleId) || roleId === CREATIVE_LAB_SEAT_ID || !Object.hasOwn(effective.roles, roleId)) {
        throw new Error(`Unknown or reserved role: ${roleId}.`);
    }
    if (pinnedInPluginOptions(options.pluginOptions, roleId))
        throw new Error(PINNED_ERROR);
    for (const root of new Set([options.sessionWorkspace, options.workspaceDir])) {
        const deps = depsFor(options, root);
        const path = studioConfigPath(deps, "project");
        if (!deps.existsSync(path))
            continue;
        const unsafe = unsafeProjectTarget(deps, "project", path);
        if (unsafe)
            throw new Error(unsafe.message);
        const loaded = readTargetDocument(deps, path);
        if (!loaded.ok)
            throw new Error(loaded.action.message);
        if (!definesModel(roleEntry(loaded.doc, roleId)))
            continue;
        return { deps, scope: "project", targetPath: path, effective };
    }
    return { deps: live, scope: "global", targetPath: globalPath, effective };
}
/** Variants a layer under the target would still apply to the new model. */
function inheritsVariants(plan, roleId) {
    const lower = [DEFAULT_ROLES[roleId]?.variantsByEffort];
    if (plan.scope === "project") {
        const global = readTargetDocument(plan.deps, studioConfigPath(plan.deps, "global"));
        if (global.ok)
            lower.push(roleEntry(global.doc, roleId).variantsByEffort);
    }
    return lower.some((variants) => isRecord(variants) && Object.keys(variants).length > 0);
}
function readForWrite(plan) {
    const loaded = readTargetDocument(plan.deps, plan.targetPath);
    if (!loaded.ok)
        throw new Error(loaded.action.message);
    return loaded.doc;
}
/** Replaces one role in the target file; `undefined` removes its entry. */
function saveRole(plan, doc, roleId, role) {
    const roles = { ...(isRecord(doc.roles) ? doc.roles : {}) };
    if (role)
        roles[roleId] = role;
    else
        delete roles[roleId];
    const unsafe = unsafeProjectTarget(plan.deps, plan.scope, plan.targetPath);
    if (unsafe)
        throw new Error(unsafe.message);
    writeFileAtomicSync(plan.targetPath, `${JSON.stringify({ ...doc, roles }, null, 2)}\n`);
}
/** Synchronous from read to rename, so nothing in this process can interleave. */
function writeRoleModel(options, roleId, model, modelInfo) {
    const plan = planWrite(options, roleId);
    const { deps, targetPath, effective } = plan;
    const doc = readForWrite(plan);
    const existing = roleEntry(doc, roleId);
    const previousModel = typeof existing.model === "string" ? existing.model : "";
    const nextRole = { ...existing, model };
    // The file's own model wins: a session workspace can differ from the live config.
    const previous = parseModelRef(previousModel || (effective.roles[roleId]?.model ?? ""));
    const changed = !previous || `${previous.providerID}/${previous.modelID}` !== model;
    let variants;
    if (changed) {
        variants = documentedVariants(deps, roleId, model, modelInfo) ?? {};
        delete nextRole.variantsByEffort;
        if (Object.keys(variants).length > 0 || inheritsVariants(plan, roleId))
            nextRole.variantsByEffort = variants;
    }
    if (isDeepStrictEqual(nextRole, existing))
        return { plan, previousModel, written: false, model };
    const snapshot = {
        hadRoleObj: isRecord(doc.roles) && isRecord(doc.roles[roleId]),
        hadModel: Object.hasOwn(existing, "model"),
        model: existing.model,
        hadVariantsByEffort: Object.hasOwn(existing, "variantsByEffort"),
        variantsByEffort: structuredClone(existing.variantsByEffort),
        savedModel: model,
        savedVariantsByEffort: structuredClone(nextRole.variantsByEffort),
    };
    saveRole(plan, doc, roleId, nextRole);
    const { snapshots } = options.state;
    const key = `${targetPath}\0${roleId}`;
    snapshots.delete(key);
    snapshots.set(key, snapshot);
    if (snapshots.size > MAX_SNAPSHOTS)
        snapshots.delete(snapshots.keys().next().value);
    return { plan, previousModel, written: true, model, ...(variants ? { variants } : {}) };
}
/** Puts the role back as the last save found it, unless the file was edited since. */
function revertRoleModel(options, roleId) {
    const plan = planWrite(options, roleId);
    const key = `${plan.targetPath}\0${roleId}`;
    const snapshot = options.state.snapshots.get(key);
    if (!snapshot)
        throw new Error("There is no saved change to revert for this role.");
    const doc = readForWrite(plan);
    const role = { ...roleEntry(doc, roleId) };
    if (role.model !== snapshot.savedModel || !isDeepStrictEqual(role.variantsByEffort, snapshot.savedVariantsByEffort)) {
        throw new Error("The role's model settings changed since the last save; nothing was reverted.");
    }
    if (snapshot.hadModel)
        role.model = snapshot.model;
    else
        delete role.model;
    if (snapshot.hadVariantsByEffort)
        role.variantsByEffort = snapshot.variantsByEffort;
    else
        delete role.variantsByEffort;
    saveRole(plan, doc, roleId, snapshot.hadRoleObj || Object.keys(role).length > 0 ? role : undefined);
    options.state.snapshots.delete(key);
    const restored = role;
    return {
        plan,
        previousModel: snapshot.savedModel,
        written: true,
        ...(typeof restored.model === "string" ? { model: restored.model } : {}),
        ...(snapshot.hadVariantsByEffort ? { variants: restored.variantsByEffort } : {}),
    };
}
/** The part of a save that runs under the file lock. */
function commit(options, roleId, write) {
    const result = write();
    const apply = result.written || options.state.reloadFailed ||
        options.getConfig().roles[roleId]?.model !== result.model;
    if (!apply)
        return { result, apply };
    try {
        options.reloadConfig?.();
    }
    catch {
        // The file is already saved; a stale running config is reported as a warning.
    }
    return { result, apply, role: options.getConfig().roles[roleId] };
}
/** Makes the written model live; the file is already saved, so nothing here can fail the request. */
async function applyLive(options, { sessionID, roleId }, { result, role }) {
    const attempt = async (action) => {
        try {
            await withDeadline(Promise.resolve().then(action), options.timeouts?.liveMs ?? LIVE_APPLY_TIMEOUT_MS, "Live apply timed out.");
            return true;
        }
        catch {
            return false;
        }
    };
    const reloaded = options.reloadAgent ? await attempt(options.reloadAgent) : false;
    if (options.reloadAgent)
        options.state.reloadFailed = !reloaded;
    if (roleId === result.plan.effective.global.directorId) {
        await attempt(() => options.syncDirectorSession?.(sessionID));
    }
    await attempt(() => options.emitState(sessionID));
    const warning = result.model !== undefined && role?.model !== result.model
        ? "Saved, but the running configuration still uses another model; check other oc-studio.json layers."
        : result.variants && !isDeepStrictEqual(role?.variantsByEffort ?? {}, result.variants)
            ? "Saved, but another config layer still sets effort variants for this role."
            : undefined;
    return { restartRequired: !reloaded, ...(warning ? { warning } : {}) };
}
/** Resolves the synchronous write for a request, doing any slow lookup first. */
async function prepareWrite(options, { roleId, model, revert }) {
    if (revert)
        return () => revertRoleModel(options, roleId);
    if (!model || !isSafeModelRef(model))
        throw new Error("Model must be a plain provider/model reference.");
    const catalog = await withDeadline(options.getModelCatalog(), options.timeouts?.catalogMs ?? CATALOG_TIMEOUT_MS, "Loading the OpenCode model catalog timed out; nothing was written.");
    const modelInfo = catalog.find((entry) => toModelOptions([entry])[0]?.id === model);
    if (!modelInfo) {
        throw new Error(`Model ${model} is not offered by the OpenCode model catalog; nothing was written.`);
    }
    return () => writeRoleModel(options, roleId, model, modelInfo);
}
/** Never rejects: every refusal and failure is reported as `ok: false`. */
export async function setSingleRoleModel(input, options) {
    const { roleId, revert } = input;
    try {
        const { targetPath } = planWrite(options, roleId);
        const prepared = prepareWrite(options, input);
        // Lookups run in parallel, but writes are queued in the order the requests arrived.
        const queued = Promise.allSettled([options.state.turn, prepared]).then(async () => {
            const write = await prepared;
            return {
                done: withConfigWriteLock(targetPath, () => commit(options, roleId, write), options.timeouts?.lockWaitMs ?? CONFIG_LOCK_WAIT_MS),
            };
        });
        options.state.turn = queued.catch(() => undefined);
        const committed = await (await queued).done;
        const { result, apply } = committed;
        const live = apply ? await applyLive(options, input, committed) : {};
        return {
            ok: true,
            roleId,
            model: result.model ?? "",
            previousModel: result.previousModel,
            writtenPath: result.plan.targetPath,
            scope: result.plan.scope,
            ...(revert ? { reverted: true, canRevert: false } : result.written ? { canRevert: true } : {}),
            ...live,
        };
    }
    catch (error) {
        return { ok: false, roleId, error: errorText(error) };
    }
}
//# sourceMappingURL=role-model-writer.js.map