/** Keeps a root director session on the director role's configured model and variant. */
import { isAutomationSessionID } from "./automation-session.js";
import { isEffortTier } from "./config.js";
import { findModelInfo, pinnedVariantOf, resolveModelRefParts } from "./delegation-models.js";
import { hasExactCatalogModel, variantsMapForModel } from "./model-fallback.js";
import { formatModelRef, parseModelRef, resolveEffortVariant } from "./variants.js";
export const MAX_ALIGNED_DIRECTOR_SESSIONS = 512;
const alignedKey = (sessionID) => `director-model-aligned:${sessionID}`;
const NOT_APPLICABLE = { outcome: "not-applicable" };
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function directorIdOf(config) {
    return config.global.directorId?.trim() || "creative-director";
}
/**
 * The configured primary only: cooldowns are temporary and the request hooks handle
 * them, while a session model switch persists.
 */
async function resolveDirectorModel(options, sessionID) {
    const config = options.getConfig();
    const director = config.roles[directorIdOf(config)];
    const base = parseModelRef(director?.model);
    if (!director || director.disabled === true || !base?.providerID)
        return undefined;
    const catalog = await options.getModelCatalog();
    if (!hasExactCatalogModel(catalog, base.providerID, base.modelID))
        return undefined;
    const locked = await options.effortState.getExplicitEffort(sessionID);
    const tier = isEffortTier(locked)
        ? locked
        : isEffortTier(director.defaultEffort)
            ? director.defaultEffort
            : isEffortTier(config.global.defaultEffort)
                ? config.global.defaultEffort
                : "balanced";
    const pinned = isEffortTier(locked) ? undefined : pinnedVariantOf(base.variant);
    const variant = pinned ??
        resolveEffortVariant(findModelInfo(catalog, base), tier, variantsMapForModel(director, base));
    return { providerID: base.providerID, id: base.modelID, ...(variant ? { variant } : {}) };
}
function sameModel(current, target) {
    const parts = resolveModelRefParts(current);
    const chosen = (variant) => (variant && variant !== "default" ? variant : "");
    return parts?.providerID === target.providerID && parts.modelID === target.id &&
        chosen(parts.variant) === chosen(target.variant);
}
/** Fail-open: a turn or an apply never breaks over this. */
export async function syncDirectorSessionModel(options, sessionID) {
    if (!sessionID || isAutomationSessionID(sessionID))
        return NOT_APPLICABLE;
    let switched;
    try {
        const { session } = options.ctx;
        if (!session.get || !session.switchModel)
            return NOT_APPLICABLE;
        const raw = await session.get({ sessionID });
        if (!isRecord(raw))
            return NOT_APPLICABLE;
        const info = isRecord(raw.data) ? raw.data : raw;
        if (info.parentID || info.agent !== directorIdOf(options.getConfig()))
            return NOT_APPLICABLE;
        const model = await resolveDirectorModel(options, sessionID);
        if (!model)
            return NOT_APPLICABLE;
        if (sameModel(info.model, model))
            return { outcome: "already-matched" };
        await session.switchModel({ sessionID, model });
        switched = formatModelRef(model.providerID, model.id, model.variant);
    }
    catch {
        return { outcome: "failed" };
    }
    // The switch stands even if the sidebar refresh does not.
    await options.emitState(sessionID).catch(() => undefined);
    return { outcome: "switched", model: switched };
}
/** One successful recovery per session, so later manual model choices are left alone. */
export class DirectorModelAlignment {
    options;
    aligned = new Set();
    pending = new Map();
    constructor(options) {
        this.options = options;
    }
    async alignOnce(sessionID) {
        if (this.aligned.has(sessionID))
            return;
        await (this.pending.get(sessionID) ?? this.start(sessionID, () => this.recover(sessionID)));
    }
    /** After an explicit preset apply; runs after any recovery already in flight. */
    async resync(sessionID) {
        const previous = this.pending.get(sessionID);
        const result = await this.start(sessionID, async () => {
            await previous;
            await this.unmark(sessionID);
            return syncDirectorSessionModel(this.options, sessionID);
        });
        return result.outcome === "switched" ? result.model : undefined;
    }
    forget(sessionID) {
        this.pending.delete(sessionID);
        void this.unmark(sessionID);
    }
    async recover(sessionID) {
        try {
            if (await this.options.storage?.get(alignedKey(sessionID)))
                return { outcome: "already-matched" };
        }
        catch {
            // Unknown history: leave the model alone and ask again on the next prompt.
            return { outcome: "failed" };
        }
        return syncDirectorSessionModel(this.options, sessionID);
    }
    start(sessionID, task) {
        const run = task();
        const current = run.then(async (result) => {
            // forget() or a newer call takes the entry away, and with it the right to mark.
            if (this.pending.get(sessionID) !== current)
                return result;
            if (result.outcome === "switched" || result.outcome === "already-matched")
                await this.mark(sessionID);
            return result;
        });
        this.pending.set(sessionID, current);
        const release = () => {
            if (this.pending.get(sessionID) === current)
                this.pending.delete(sessionID);
        };
        void current.then(release, release);
        return current;
    }
    async mark(sessionID) {
        this.aligned.add(sessionID);
        if (this.aligned.size > MAX_ALIGNED_DIRECTOR_SESSIONS)
            this.aligned.delete(this.aligned.values().next().value);
        // Without storage the marker still holds until the plugin reloads.
        await this.options.storage?.set(alignedKey(sessionID), true).catch(() => undefined);
    }
    async unmark(sessionID) {
        this.aligned.delete(sessionID);
        await this.options.storage?.remove(alignedKey(sessionID)).catch(() => undefined);
    }
}
//# sourceMappingURL=director-model-sync.js.map