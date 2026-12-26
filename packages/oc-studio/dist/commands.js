import { injectCommandTurn } from "./client-workspace.js";
import { isEffortMode, isEffortTier } from "./config.js";
import { findModelInfo, resolveModelRefParts } from "./delegation.js";
import { variantsMapForModel } from "./model-fallback.js";
import { formatModelRef, resolveEffortVariant } from "./variants.js";
export const OC_EFFORT_COMMAND_NAME = "oc-effort";
export const OC_EFFORT_COMMAND_DESCRIPTION = "Set or inspect session effort: low, balanced, deep, or auto. Example: /oc-effort low";
/** Reads the effort mode from the first word of the command argument. */
export function parseEffortCommandArg(text) {
    const token = text?.trim().split(/\s+/, 1)[0]?.toLowerCase();
    return isEffortMode(token) ? token : undefined;
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
const pendingEffortModes = new Map();
function serializePerSession(sessionID, task) {
    const previous = pendingEffortModes.get(sessionID) ?? Promise.resolve();
    const run = previous.then(task);
    const settled = run.then(() => undefined, () => undefined);
    pendingEffortModes.set(sessionID, settled);
    void settled.then(() => {
        if (pendingEffortModes.get(sessionID) === settled)
            pendingEffortModes.delete(sessionID);
    });
    return run;
}
function errorMessage(error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.split(/\r?\n/)[0]?.slice(0, 200) ?? message;
}
async function writeEffort(effortState, sessionID, mode) {
    if (typeof effortState.setEffort === "function") {
        await effortState.setEffort(sessionID, mode);
        return;
    }
    if (typeof effortState.set === "function") {
        await effortState.set(sessionID, mode);
        return;
    }
    if (typeof effortState.setEffortSync === "function") {
        effortState.setEffortSync(sessionID, mode);
        return;
    }
    throw new Error("effortState does not expose setEffort, set, or setEffortSync.");
}
async function sessionModelOf(ctx, sessionID) {
    const result = await ctx.session.get({ sessionID });
    if (!isRecord(result))
        return undefined;
    const info = isRecord(result.data) ? result.data : result;
    return resolveModelRefParts(info.model);
}
async function loadCatalogSafe(getModelCatalog) {
    if (typeof getModelCatalog !== "function")
        return [];
    try {
        const catalog = await getModelCatalog();
        if (!Array.isArray(catalog))
            return [];
        return catalog.filter((entry) => isRecord(entry));
    }
    catch {
        return [];
    }
}
/**
 * Persists the effort mode for a session and switches the session model to
 * the catalog-verified variant for that tier (or the resolved default variant
 * on `auto`, unpinning the base model when none resolves) on the session's
 * active model. Switching is best-effort: failures are reported as a
 * `warning` instead of throwing, mirroring the RPC `setEffort` contract.
 */
export async function applyEffortMode(options, sessionID, mode) {
    if (!isEffortMode(mode)) {
        throw new TypeError(`Invalid effort mode: ${String(mode)}`);
    }
    return serializePerSession(sessionID, () => applyEffortModeSerialized(options, sessionID, mode));
}
async function applyEffortModeSerialized(options, sessionID, mode) {
    await writeEffort(options.effortState, sessionID, mode);
    let warning;
    let appliedModel;
    try {
        const base = await sessionModelOf(options.ctx, sessionID);
        if (!base || base.providerID.length === 0) {
            if (mode !== "auto") {
                warning = "No active session model is available to switch; effort lock recorded only.";
            }
        }
        else {
            const catalog = await loadCatalogSafe(options.getModelCatalog);
            const config = options.getConfig?.() ?? options.config;
            const director = config?.roles?.[config.global.directorId];
            const globalDefault = config?.global?.defaultEffort;
            const tier = mode === "auto"
                ? isEffortTier(director?.defaultEffort)
                    ? director.defaultEffort
                    : isEffortTier(globalDefault)
                        ? globalDefault
                        : "balanced"
                : mode;
            const variant = resolveEffortVariant(findModelInfo(catalog, base), tier, director ? variantsMapForModel(director, base) : undefined);
            const model = {
                id: base.modelID,
                providerID: base.providerID,
                ...(variant ? { variant } : {}),
            };
            await options.ctx.session.switchModel({ sessionID, model });
            appliedModel = formatModelRef(base.providerID, base.modelID, variant);
        }
    }
    catch (error) {
        warning = `Could not switch the session model for effort "${mode}": ${errorMessage(error)}`;
    }
    return {
        effortMode: mode,
        ...(appliedModel ? { appliedModel } : {}),
        ...(warning ? { warning } : {}),
    };
}
/** Reports the current effort and usage; reporting failures are not command failures. */
async function reportEffort(options, sessionID) {
    try {
        // An unreadable state only drops the "current" line; the usage still goes out.
        const current = await Promise.resolve()
            .then(() => options.effortState.getEffort?.(sessionID))
            .catch(() => undefined);
        const text = [
            "The user ran /oc-effort without a recognized mode; nothing was changed.",
            ...(current ? [`Current effort: ${current}`] : []),
            "Relay this briefly. To change it, use one of:",
            ...["low", "balanced", "deep", "auto"].map((mode) => `/oc-effort ${mode}`),
        ].join("\n");
        await injectCommandTurn(options.ctx, sessionID, text, OC_EFFORT_COMMAND_NAME);
    }
    catch (error) {
        console.warn(`[oc-studio] Could not report session effort: ${errorMessage(error)}`);
    }
}
/**
 * Registers `/oc-effort` through the command editor. A recognized mode
 * persists the session effort, switches the session model, and notifies
 * `onStateChange` so the RPC layer can emit `state.updated`; anything else
 * reports the current effort. Returns the registered names.
 */
export function registerCommands(editor, options) {
    editor.add({
        name: OC_EFFORT_COMMAND_NAME,
        description: OC_EFFORT_COMMAND_DESCRIPTION,
        execute: async ({ sessionID, prompt }) => {
            const mode = parseEffortCommandArg(prompt?.text);
            if (!mode)
                return reportEffort(options, sessionID);
            await applyEffortMode(options, sessionID, mode);
            await options.onStateChange?.(sessionID);
        },
    });
    return [OC_EFFORT_COMMAND_NAME];
}
//# sourceMappingURL=commands.js.map