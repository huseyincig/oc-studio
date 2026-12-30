import { parseModelRef } from "./variants.js";
export const MAX_MODEL_COOLDOWNS = 16;
const MINUTE_MS = 60_000;
/** Lowercased `provider/model` identity used for cooldowns and comparisons. */
export function modelKey(providerID, modelID) {
    return `${providerID}/${modelID}`.toLowerCase();
}
/** Bounded per-setup memory of models to avoid; entries expire lazily, without timers. */
export class ModelCooldownStore {
    now;
    entries = new Map();
    constructor(now = Date.now) {
        this.now = now;
    }
    isCooling(key) {
        const id = key.toLowerCase();
        const entry = this.entries.get(id);
        if (entry === undefined)
            return false;
        if (entry.until > this.now())
            return true;
        this.entries.delete(id);
        return false;
    }
    /** An active cooldown is never extended, so repeated failures cannot pin a model out. */
    mark(key, durationMs, reason) {
        const id = key.toLowerCase();
        if (this.isCooling(id))
            return;
        const trippedAt = this.now();
        this.entries.set(id, { until: trippedAt + durationMs, trippedAt, reason });
        if (this.entries.size > MAX_MODEL_COOLDOWNS)
            this.entries.delete(this.entries.keys().next().value);
    }
    /**
     * Clears a cooldown after a verified success. `at` should be when the successful run
     * started: a run that began before the trip says nothing about the model since then.
     */
    recordSuccess(key, at = this.now()) {
        const id = key.toLowerCase();
        if (!this.isCooling(id) || !(at > this.entries.get(id).trippedAt))
            return false;
        this.entries.delete(id);
        return true;
    }
    /** Active cooldowns only, at most {@link MAX_MODEL_COOLDOWNS}. */
    snapshot() {
        return [...this.entries.keys()]
            .filter((id) => this.isCooling(id))
            .map((id) => {
            const { until, trippedAt, reason } = this.entries.get(id);
            return { model: id, untilMs: until, trippedAtMs: trippedAt, ...(reason ? { reason } : {}) };
        });
    }
}
/** Quota only falls back to a different model; billing and credential failures never do. */
export function isFallbackEligibleForFailure(role, failureClass) {
    const fallback = parseModelRef(role?.fallback?.model);
    if (!fallback)
        return false;
    if (failureClass === "rate-limit" || failureClass === "transient" || failureClass === "model-deprecated") {
        return true;
    }
    if (failureClass !== "quota")
        return false;
    const primary = parseModelRef(role?.model);
    return (!!primary &&
        modelKey(primary.providerID, primary.modelID) !== modelKey(fallback.providerID, fallback.modelID));
}
/** How long to avoid a model after a failure; undefined means the failure must not fall back. */
export function cooldownDurationFor(failureClass, { attempt, retryAfterMs, config }) {
    if (failureClass === "rate-limit") {
        const hint = typeof retryAfterMs === "number" && retryAfterMs > 0
            ? retryAfterMs
            : config?.rateLimitCooldownMs ?? 5 * MINUTE_MS;
        return Math.min(Math.max(hint, MINUTE_MS), 15 * MINUTE_MS);
    }
    if (failureClass === "transient") {
        return attempt >= 2 ? config?.transientCooldownMs ?? 2 * MINUTE_MS : undefined;
    }
    if (failureClass === "model-deprecated")
        return config?.deprecatedCooldownMs ?? 60 * MINUTE_MS;
    if (failureClass === "quota")
        return config?.quotaCooldownMs ?? 30 * MINUTE_MS;
    return undefined;
}
const PROVIDER_TRANSPORT_TAGS = new Set([
    "providertransport", "providerinternal", "providerinternalprovider",
]);
/**
 * True only when the host tagged the error as coming from the provider layer. The `transient`
 * class also matches local timeouts, refused connections and 5xx text from tools or MCP servers.
 */
export function isProviderTransportError(error, depth = 0) {
    if (typeof error !== "object" || error === null || depth > 3)
        return false;
    const record = error;
    const tagged = [record.type, record._tag].some((tag) => typeof tag === "string" && PROVIDER_TRANSPORT_TAGS.has(tag.toLowerCase().replace(/[._\s-]/g, "")));
    return tagged || [record.error, record.cause, record.reason].some((nested) => isProviderTransportError(nested, depth + 1));
}
/**
 * Cools a role's primary after a failed delegated run, so the next one takes the fallback.
 * Does nothing unless `ran` is that primary: a failing fallback must not count against it.
 */
export function coolRolePrimary(config, cooldowns, { agent, ran, failureClass, providerExhausted }) {
    const role = config?.roles?.[agent];
    const primary = parseModelRef(role?.model);
    const used = parseModelRef(ran);
    if (!primary || !used || !isFallbackEligibleForFailure(role, failureClass))
        return;
    const key = modelKey(primary.providerID, primary.modelID);
    // A transient failure counts only once it is known to be the provider's and already retried.
    const duration = cooldownDurationFor(failureClass, {
        attempt: providerExhausted ? 2 : 1,
        config: config?.global?.fallback,
    });
    if (duration && modelKey(used.providerID, used.modelID) === key)
        cooldowns?.mark(key, duration, failureClass);
}
/** Exact provider and model id match; an id offered by another provider does not count. */
export function hasExactCatalogModel(catalog, providerID, modelID) {
    const provider = providerID.toLowerCase();
    return (provider.length > 0 &&
        catalog.some((entry) => entry.providerID?.toLowerCase() === provider && (entry.id ?? entry.modelID) === modelID));
}
/** The model a role should run on now; undefined when the role configures none. */
export function selectRoleModel(role, catalog, cooldowns) {
    const primary = parseModelRef(role?.model);
    if (!role || !primary)
        return undefined;
    const selected = { base: primary, variantsByEffort: role.variantsByEffort, usedFallback: false };
    const fallback = parseModelRef(role.fallback?.model);
    if (!primary.providerID || !fallback || !hasExactCatalogModel(catalog, fallback.providerID, fallback.modelID)) {
        return selected;
    }
    const cooling = (ref) => !!cooldowns?.isCooling(modelKey(ref.providerID, ref.modelID));
    const missing = !hasExactCatalogModel(catalog, primary.providerID, primary.modelID);
    if (!missing && (!cooling(primary) || cooling(fallback)))
        return selected;
    return { base: fallback, variantsByEffort: role.fallback?.variantsByEffort, usedFallback: true };
}
/** The variant map for the model a session runs; unrelated models keep the role's map. */
export function variantsMapForModel(role, active) {
    const key = modelKey(active.providerID, active.modelID);
    const matches = (ref) => {
        const parsed = parseModelRef(ref);
        return !!parsed && modelKey(parsed.providerID, parsed.modelID) === key;
    };
    if (!matches(role.model) && matches(role.fallback?.model))
        return role.fallback?.variantsByEffort;
    return role.variantsByEffort;
}
//# sourceMappingURL=model-fallback.js.map