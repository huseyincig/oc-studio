/** Single-hop role model fallback: cooldowns, eligibility and selection. */
import type { FallbackConfig, OcStudioConfig, RoleConfig, VariantsByEffort } from "./config.js";
import type { ModelRefParts } from "./delegation-models.js";
import type { FailureClass } from "./failure-classifier.js";
import { parseModelRef } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

export const MAX_MODEL_COOLDOWNS = 16;

const MINUTE_MS = 60_000;

/** Lowercased `provider/model` identity used for cooldowns and comparisons. */
export function modelKey(providerID: string, modelID: string): string {
  return `${providerID}/${modelID}`.toLowerCase();
}

interface Cooldown {
  until: number;
  trippedAt: number;
  reason: FailureClass | undefined;
}

export interface CooldownSnapshot {
  model: string;
  untilMs: number;
  trippedAtMs: number;
  reason?: FailureClass;
}

/** Bounded per-setup memory of models to avoid; entries expire lazily, without timers. */
export class ModelCooldownStore {
  private readonly entries = new Map<string, Cooldown>();

  constructor(private readonly now: () => number = Date.now) {}

  isCooling(key: string): boolean {
    const id = key.toLowerCase();
    const entry = this.entries.get(id);
    if (entry === undefined) return false;
    if (entry.until > this.now()) return true;
    this.entries.delete(id);
    return false;
  }

  /** An active cooldown is never extended, so repeated failures cannot pin a model out. */
  mark(key: string, durationMs: number, reason?: FailureClass): void {
    const id = key.toLowerCase();
    if (this.isCooling(id)) return;
    const trippedAt = this.now();
    this.entries.set(id, { until: trippedAt + durationMs, trippedAt, reason });
    if (this.entries.size > MAX_MODEL_COOLDOWNS) this.entries.delete(this.entries.keys().next().value!);
  }

  /**
   * Clears a cooldown after a verified success. `at` should be when the successful run
   * started: a run that began before the trip says nothing about the model since then.
   */
  recordSuccess(key: string, at: number = this.now()): boolean {
    const id = key.toLowerCase();
    if (!this.isCooling(id) || !(at > this.entries.get(id)!.trippedAt)) return false;
    this.entries.delete(id);
    return true;
  }

  /** Active cooldowns only, at most {@link MAX_MODEL_COOLDOWNS}. */
  snapshot(): CooldownSnapshot[] {
    return [...this.entries.keys()]
      .filter((id) => this.isCooling(id))
      .map((id) => {
        const { until, trippedAt, reason } = this.entries.get(id)!;
        return { model: id, untilMs: until, trippedAtMs: trippedAt, ...(reason ? { reason } : {}) };
      });
  }
}

/** Quota only falls back to a different model; billing and credential failures never do. */
export function isFallbackEligibleForFailure(role: RoleConfig | undefined, failureClass: FailureClass): boolean {
  const fallback = parseModelRef(role?.fallback?.model);
  if (!fallback) return false;
  if (failureClass === "rate-limit" || failureClass === "transient" || failureClass === "model-deprecated") {
    return true;
  }
  if (failureClass !== "quota") return false;
  const primary = parseModelRef(role?.model);
  return (
    !!primary &&
    modelKey(primary.providerID, primary.modelID) !== modelKey(fallback.providerID, fallback.modelID)
  );
}

/** How long to avoid a model after a failure; undefined means the failure must not fall back. */
export function cooldownDurationFor(
  failureClass: FailureClass,
  { attempt, retryAfterMs, config }: {
    attempt: number;
    retryAfterMs?: number | undefined;
    config?: FallbackConfig | undefined;
  },
): number | undefined {
  if (failureClass === "rate-limit") {
    const hint = typeof retryAfterMs === "number" && retryAfterMs > 0
      ? retryAfterMs
      : config?.rateLimitCooldownMs ?? 5 * MINUTE_MS;
    return Math.min(Math.max(hint, MINUTE_MS), 15 * MINUTE_MS);
  }
  if (failureClass === "transient") {
    return attempt >= 2 ? config?.transientCooldownMs ?? 2 * MINUTE_MS : undefined;
  }
  if (failureClass === "model-deprecated") return config?.deprecatedCooldownMs ?? 60 * MINUTE_MS;
  if (failureClass === "quota") return config?.quotaCooldownMs ?? 30 * MINUTE_MS;
  return undefined;
}

const PROVIDER_TRANSPORT_TAGS: ReadonlySet<string> = new Set([
  "providertransport", "providerinternal", "providerinternalprovider",
]);

/**
 * True only when the host tagged the error as coming from the provider layer. The `transient`
 * class also matches local timeouts, refused connections and 5xx text from tools or MCP servers.
 */
export function isProviderTransportError(error: unknown, depth = 0): boolean {
  if (typeof error !== "object" || error === null || depth > 3) return false;
  const record = error as Record<string, unknown>;
  const tagged = [record.type, record._tag].some(
    (tag) => typeof tag === "string" && PROVIDER_TRANSPORT_TAGS.has(tag.toLowerCase().replace(/[._\s-]/g, "")),
  );
  return tagged || [record.error, record.cause, record.reason].some((nested) => isProviderTransportError(nested, depth + 1));
}

/**
 * Cools a role's primary after a failed delegated run, so the next one takes the fallback.
 * Does nothing unless `ran` is that primary: a failing fallback must not count against it.
 */
export function coolRolePrimary(
  config: OcStudioConfig | undefined,
  cooldowns: ModelCooldownStore | undefined,
  { agent, ran, failureClass, providerExhausted }: {
    agent: string;
    ran: string | undefined;
    failureClass: FailureClass;
    /** A provider error that outlived the host's own retries. */
    providerExhausted?: boolean;
  },
): void {
  const role = config?.roles?.[agent];
  const primary = parseModelRef(role?.model);
  const used = parseModelRef(ran);
  if (!primary || !used || !isFallbackEligibleForFailure(role, failureClass)) return;
  const key = modelKey(primary.providerID, primary.modelID);
  // A transient failure counts only once it is known to be the provider's and already retried.
  const duration = cooldownDurationFor(failureClass, {
    attempt: providerExhausted ? 2 : 1,
    config: config?.global?.fallback,
  });
  if (duration && modelKey(used.providerID, used.modelID) === key) cooldowns?.mark(key, duration, failureClass);
}

/** Exact provider and model id match; an id offered by another provider does not count. */
export function hasExactCatalogModel(
  catalog: readonly ModelInfoLike[],
  providerID: string,
  modelID: string,
): boolean {
  const provider = providerID.toLowerCase();
  return (
    provider.length > 0 &&
    catalog.some(
      (entry) => entry.providerID?.toLowerCase() === provider && (entry.id ?? entry.modelID) === modelID,
    )
  );
}

export interface RoleModelSelection {
  base: ModelRefParts;
  /** The map belonging to `base`; a fallback never inherits the primary's. */
  variantsByEffort: VariantsByEffort | undefined;
  usedFallback: boolean;
}

/** The model a role should run on now; undefined when the role configures none. */
export function selectRoleModel(
  role: RoleConfig | undefined,
  catalog: readonly ModelInfoLike[],
  cooldowns?: ModelCooldownStore,
): RoleModelSelection | undefined {
  const primary = parseModelRef(role?.model);
  if (!role || !primary) return undefined;
  const selected = { base: primary, variantsByEffort: role.variantsByEffort, usedFallback: false };
  const fallback = parseModelRef(role.fallback?.model);
  if (!primary.providerID || !fallback || !hasExactCatalogModel(catalog, fallback.providerID, fallback.modelID)) {
    return selected;
  }
  const cooling = (ref: ModelRefParts): boolean => !!cooldowns?.isCooling(modelKey(ref.providerID, ref.modelID));
  const missing = !hasExactCatalogModel(catalog, primary.providerID, primary.modelID);
  if (!missing && (!cooling(primary) || cooling(fallback))) return selected;
  return { base: fallback, variantsByEffort: role.fallback?.variantsByEffort, usedFallback: true };
}

/** The variant map for the model a session runs; unrelated models keep the role's map. */
export function variantsMapForModel(
  role: RoleConfig,
  active: { providerID: string; modelID: string },
): VariantsByEffort | undefined {
  const key = modelKey(active.providerID, active.modelID);
  const matches = (ref: string | null | undefined): boolean => {
    const parsed = parseModelRef(ref);
    return !!parsed && modelKey(parsed.providerID, parsed.modelID) === key;
  };
  if (!matches(role.model) && matches(role.fallback?.model)) return role.fallback?.variantsByEffort;
  return role.variantsByEffort;
}
