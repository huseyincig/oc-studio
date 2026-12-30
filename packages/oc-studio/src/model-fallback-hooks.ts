/** Session hooks that apply the role fallback and the default role variant. */
import { Model } from "@opencode/plugin";
import type { Plugin } from "@opencode/plugin";
import { isEffortTier } from "./config.js";
import type { EffortTier, OcStudioConfig, RoleConfig } from "./config.js";
import { findModelInfo, pinnedVariantOf } from "./delegation-models.js";
import { delegatedEffortOf, delegatingSessionOf } from "./delegation-workers.js";
import type { EffortStateManager } from "./effort-state.js";
import { classifyFailure } from "./failure-classifier.js";
import type { FailureClass } from "./failure-classifier.js";
import { cooldownDurationFor, isFallbackEligibleForFailure, modelKey, selectRoleModel } from "./model-fallback.js";
import type { ModelCooldownStore, RoleModelSelection } from "./model-fallback.js";
import {
  formatModelRef,
  getAvailableVariantIds,
  isPersistentVariant,
  parseModelRef,
  resolveEffortVariant,
} from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

export const MAX_SWITCHED_SESSIONS = 200;

/** A session this plugin moved to a fallback model on another provider. */
export interface ActiveFallback {
  sessionID: string;
  agent: string;
  primaryRef: string;
  fallbackRef: string;
  switchedAt: number;
  reason: FailureClass;
}

/** `active: false` means the session was restored or is no longer tracked. */
export type FallbackChange = ActiveFallback & { active: boolean };

export interface ModelFallbackHookOptions {
  getConfig: () => OcStudioConfig;
  effortState: EffortStateManager;
  cooldowns: ModelCooldownStore;
  getModelCatalog: () => Promise<ModelInfoLike[]>;
  onFallbackChange?: (change: FallbackChange) => void;
  /** A swap left to model resolution; the plugin never switches the session, so never restores it. */
  onSameProviderFallback?: (entry: ActiveFallback) => void;
  /** Sees each primary request before shaping; true when it ended a recorded same-provider swap. */
  onPrimaryRequest?: (sessionID: string, agent: string, primaryKey: string) => boolean;
}

export interface ModelFallbackController {
  getActiveFallbacks(): ActiveFallback[];
  /** Switches back once the primary has cooled down, unless the session's model was changed since. */
  maybeRestorePrimary(sessionID: string, currentModel: string | ActiveModel): Promise<boolean>;
  /** `startedAt` is when the successful run began; returns whether a cooldown was cleared. */
  onSessionModelSuccess(sessionID: string, modelRef: string, startedAt?: number): boolean;
  /** Takes back ownership of a switch made before a reload. */
  hydrateActiveFallback(entry: ActiveFallback): void;
}

interface RegistrationLike {
  dispose: () => Promise<void> | void;
}

interface ActiveModel {
  providerID: string;
  id: string;
  variant?: string | undefined;
}

type SessionHost = Pick<Plugin.Context["session"], "hook"> &
  Partial<Pick<Plugin.Context["session"], "switchModel" | "get">>;

/** The agent's role, only while the request still uses its configured primary. */
function primaryRoleOf(config: OcStudioConfig, agent: string, model: ActiveModel): RoleConfig | undefined {
  const role = Object.hasOwn(config.roles, agent) ? config.roles[agent] : undefined;
  const primary = parseModelRef(role?.model);
  if (!primary || modelKey(primary.providerID, primary.modelID) !== modelKey(model.providerID, model.id)) {
    return undefined;
  }
  return role;
}

async function effectiveTier(
  effortState: EffortStateManager,
  sessionID: string,
  role: RoleConfig,
  variant: string | undefined,
): Promise<EffortTier> {
  const locked = await effortState.getExplicitEffort(sessionID);
  if (isEffortTier(locked)) return locked;
  const delegated = delegatedEffortOf(effortState, sessionID);
  if (isEffortTier(delegated)) return delegated;
  const matching = variant
    ? Object.entries(role.variantsByEffort ?? {}).filter(([, mapped]) => mapped === variant)
    : [];
  if (matching.length === 1 && isEffortTier(matching[0]![0])) return matching[0]![0];
  return isEffortTier(role.defaultEffort) ? role.defaultEffort : "balanced";
}

/** A `/oc-*` lock on this session or on the one that delegated to it. */
async function isEffortLocked(effortState: EffortStateManager, sessionID: string): Promise<boolean> {
  if (isEffortTier(await effortState.getExplicitEffort(sessionID))) return true;
  const parentID = delegatingSessionOf(effortState, sessionID);
  return !!parentID && isEffortTier(await effortState.getExplicitEffort(parentID));
}

/** The fallback reference with its own variant; a session lock beats a pinned one. */
async function fallbackRefFor(
  effortState: EffortStateManager,
  sessionID: string,
  { base, variantsByEffort }: RoleModelSelection,
  providerID: string,
  catalog: readonly ModelInfoLike[],
  tier: EffortTier,
): Promise<string> {
  const locked = await isEffortLocked(effortState, sessionID);
  const pinned = locked ? undefined : pinnedVariantOf(base.variant);
  const variant = pinned ?? resolveEffortVariant(findModelInfo(catalog, base), tier, variantsByEffort);
  return formatModelRef(providerID, base.modelID, variant);
}

/** The replacement model for a resolving request, or undefined to leave it alone. */
async function resolveModel(
  options: ModelFallbackHookOptions,
  event: { sessionID: string; agent: string; kind: string; model: ActiveModel },
): Promise<{ ref: string; fallback: boolean } | undefined> {
  const { model } = event;
  const role = primaryRoleOf(options.getConfig(), event.agent, model);
  if (!role) return undefined;
  const catalog = await options.getModelCatalog();
  const selected = selectRoleModel(role, catalog, options.cooldowns);
  // The host only allows swapping to another model of the same provider.
  const swap = selected?.usedFallback && selected.base.providerID.toLowerCase() === model.providerID.toLowerCase();
  const info = findModelInfo(catalog, { providerID: model.providerID, modelID: model.id });
  // Agent registration cannot see the catalog, so its mapped variant may not exist.
  const unavailable = !!model.variant && model.variant !== "default" && !!info &&
    !getAvailableVariantIds(info).includes(model.variant);
  if (!swap && !unavailable && (event.kind !== "primary" || model.variant)) return undefined;
  const tier = await effectiveTier(options.effortState, event.sessionID, role, model.variant);
  if (swap) {
    const ref = await fallbackRefFor(options.effortState, event.sessionID, selected, model.providerID, catalog, tier);
    return { ref, fallback: true };
  }
  if (unavailable) {
    const variant = resolveEffortVariant(info, tier, role.variantsByEffort);
    return { ref: formatModelRef(model.providerID, model.id, variant), fallback: false };
  }
  const mapped = role.variantsByEffort?.[tier];
  if (!mapped || isPersistentVariant(mapped) || !getAvailableVariantIds(info).includes(mapped)) return undefined;
  return { ref: formatModelRef(model.providerID, model.id, mapped), fallback: false };
}

function keyOfRef(ref: string): string | undefined {
  const parsed = parseModelRef(ref);
  return parsed && modelKey(parsed.providerID, parsed.modelID);
}

/** Full identity including the variant; `default` is the same as none. */
function identityOf(model: string | ActiveModel): string | undefined {
  const parsed = typeof model === "string" ? parseModelRef(model) : undefined;
  if (typeof model === "string" && !parsed) return undefined;
  const providerID = typeof model === "string" ? parsed!.providerID : model.providerID;
  const id = typeof model === "string" ? parsed!.modelID : model.id;
  const variant = typeof model === "string" ? parsed!.variant : model.variant;
  return `${modelKey(providerID, id)}#${variant && variant !== "default" ? variant : ""}`;
}

/** True only when the session's own model is readable and no longer the one that failed. */
async function movedAway(session: SessionHost, sessionID: string, failed: ActiveModel): Promise<boolean> {
  if (typeof session.get !== "function") return false;
  try {
    const raw = (await session.get({ sessionID } as Parameters<NonNullable<SessionHost["get"]>>[0])) as unknown as
      { model?: Partial<ActiveModel>; data?: { model?: Partial<ActiveModel> } } | undefined;
    const current = raw?.data?.model ?? raw?.model;
    if (!current?.providerID || !current.id) return false;
    if (modelKey(current.providerID, current.id) !== modelKey(failed.providerID, failed.id)) return true;
    // Model resolution may add a variant per request, so only two explicit ones can disagree.
    const chosen = (variant?: string): string => (variant && variant !== "default" ? variant : "");
    const [now, then] = [chosen(current.variant), chosen(failed.variant)];
    return !!now && !!then && now !== then;
  } catch {
    return false;
  }
}

/** Cross-provider switches made by this plugin, so they can be undone and never repeat. */
class SessionFailovers implements ModelFallbackController {
  private readonly switched = new Map<string, ActiveFallback>();

  constructor(
    private readonly session: SessionHost,
    private readonly options: ModelFallbackHookOptions,
  ) {}

  getActiveFallbacks(): ActiveFallback[] {
    return [...this.switched.values()].map((entry) => ({ ...entry }));
  }

  hydrateActiveFallback(entry: ActiveFallback): void {
    if (this.switched.has(entry.sessionID) || this.switched.size >= MAX_SWITCHED_SESSIONS) return;
    this.switched.set(entry.sessionID, { ...entry });
  }

  async failOver(entry: ActiveFallback, failed: ActiveModel): Promise<boolean> {
    const { sessionID, fallbackRef } = entry;
    if (!this.session.switchModel || !sessionID || this.switched.has(sessionID)) return false;
    // Reserved before the await so a concurrent failure cannot switch twice.
    this.switched.set(sessionID, entry);
    try {
      // The user may have picked another model while the catalog was loading.
      if (await movedAway(this.session, sessionID, failed)) {
        this.switched.delete(sessionID);
        return false;
      }
      await this.session.switchModel({ sessionID, model: Model.Ref.parse(fallbackRef) });
    } catch {
      this.switched.delete(sessionID);
      return false;
    }
    if (this.switched.size > MAX_SWITCHED_SESSIONS) this.forget(this.switched.keys().next().value!);
    this.notify(entry, true);
    return true;
  }

  async maybeRestorePrimary(sessionID: string, currentModel: string | ActiveModel): Promise<boolean> {
    const entry = this.switched.get(sessionID);
    if (!entry) return false;
    if (identityOf(currentModel) !== identityOf(entry.fallbackRef)) {
      // Someone else chose this model; it is no longer ours to change.
      this.forget(sessionID);
      return false;
    }
    if (!this.session.switchModel || this.options.cooldowns.isCooling(keyOfRef(entry.primaryRef)!)) return false;
    this.switched.delete(sessionID);
    try {
      await this.session.switchModel({ sessionID, model: Model.Ref.parse(entry.primaryRef) });
    } catch {
      this.switched.set(sessionID, entry);
      return false;
    }
    this.notify(entry, false);
    return true;
  }

  async beforeRequest(event: { sessionID: string; agent: string; kind: string; model: ActiveModel }): Promise<void> {
    // Auxiliary requests run other models and say nothing about the session's choice.
    if (event.kind !== "primary") return;
    const entry = this.switched.get(event.sessionID);
    if (!entry) return;
    if (entry.agent !== event.agent) return this.forget(event.sessionID);
    await this.maybeRestorePrimary(event.sessionID, event.model);
  }

  onSessionModelSuccess(sessionID: string, modelRef: string, startedAt?: number): boolean {
    const key = keyOfRef(modelRef);
    if (!key) return false;
    const cleared = this.options.cooldowns.recordSuccess(key, startedAt);
    const entry = this.switched.get(sessionID);
    // A newer success on the primary means the session is already back on it.
    if (cleared && entry && keyOfRef(entry.primaryRef) === key) this.forget(sessionID);
    return cleared;
  }

  private forget(sessionID: string): void {
    const entry = this.switched.get(sessionID);
    if (!entry) return;
    this.switched.delete(sessionID);
    this.notify(entry, false);
  }

  private notify(entry: ActiveFallback, active: boolean): void {
    try {
      this.options.onFallbackChange?.({ ...entry, active });
    } catch {
      // Status reporting must not affect the switch.
    }
  }
}

/** Registers both hooks; every handle is pushed at once so setup rollback sees it. */
export async function registerModelFallbackHooks(
  session: SessionHost,
  options: ModelFallbackHookOptions,
  handles: RegistrationLike[],
): Promise<ModelFallbackController> {
  const failovers = new SessionFailovers(session, options);
  // Without model resolution an immediate retry would hit the same model again.
  let canSwap = false;
  /** Session to the cooldown episode already reported for it. */
  const reported = new Map<string, string>();
  const firstReport = (sessionID: string, primaryKey: string): boolean => {
    const trippedAt = options.cooldowns.snapshot().find((item) => item.model === primaryKey)?.trippedAtMs;
    const episode = `${primaryKey}@${trippedAt}`;
    if (reported.get(sessionID) === episode) return false;
    reported.delete(sessionID);
    reported.set(sessionID, episode);
    if (reported.size > MAX_SWITCHED_SESSIONS) reported.delete(reported.keys().next().value!);
    return true;
  };
  handles.push(
    await session.hook("retry", async (event) => {
      try {
        const role = primaryRoleOf(options.getConfig(), event.agent, event.model);
        if (!role) return;
        const { failureClass } = classifyFailure(event.error);
        if (!isFallbackEligibleForFailure(role, failureClass)) return;
        const duration = cooldownDurationFor(failureClass, {
          attempt: event.attempt,
          retryAfterMs: event.error.retryAfterMs,
          config: options.getConfig().global.fallback,
        });
        if (duration === undefined) return;
        options.cooldowns.mark(modelKey(event.model.providerID, event.model.id), duration, failureClass);
        if (event.attempt > 2) return;
        const catalog = await options.getModelCatalog();
        const selected = selectRoleModel(role, catalog, options.cooldowns);
        if (!selected?.usedFallback) return;
        const sameProvider = selected.base.providerID.toLowerCase() === event.model.providerID.toLowerCase();
        if (sameProvider) {
          if (!canSwap) return;
          event.decision = { retry: true, delay: 0 };
          const primaryKey = modelKey(event.model.providerID, event.model.id);
          if (!options.onSameProviderFallback || !firstReport(event.sessionID, primaryKey)) return;
        } else if (!session.switchModel) return;
        const tier = await effectiveTier(options.effortState, event.sessionID, role, event.model.variant);
        const entry: ActiveFallback = {
          sessionID: event.sessionID,
          agent: event.agent,
          primaryRef: formatModelRef(event.model.providerID, event.model.id, event.model.variant),
          fallbackRef: await fallbackRefFor(
            options.effortState,
            event.sessionID,
            selected,
            sameProvider ? event.model.providerID : selected.base.providerID,
            catalog,
            tier,
          ),
          switchedAt: Date.now(),
          reason: failureClass,
        };
        if (sameProvider) return options.onSameProviderFallback?.(entry);
        const switched = await failovers.failOver(entry, event.model);
        // The host's next attempt resolves the session's new model.
        if (switched) event.decision = { retry: true, delay: 0 };
      } catch {
        // The host's own retry decision stands.
      }
    }),
  );
  try {
    handles.push(
      await session.hook("experimental.model.resolve", async (event) => {
        try {
          await failovers.beforeRequest(event);
          const primary = event.kind === "primary";
          // A cleared entry is reported afresh if the session comes back to the same cooldown.
          if (primary && event.agent && options.onPrimaryRequest?.(
            event.sessionID, event.agent, modelKey(event.model.providerID, event.model.id),
          )) reported.delete(event.sessionID);
          const resolved = await resolveModel(options, event);
          if (!resolved) return;
          const requested = event.model;
          event.model = Model.Ref.parse(resolved.ref);
          if (!primary || !resolved.fallback || !options.onSameProviderFallback) return;
          const primaryKey = modelKey(requested.providerID, requested.id);
          const cooling = options.cooldowns.snapshot().find((item) => item.model === primaryKey);
          if (!cooling || !firstReport(event.sessionID, primaryKey)) return;
          options.onSameProviderFallback({
            sessionID: event.sessionID,
            agent: event.agent,
            primaryRef: formatModelRef(requested.providerID, requested.id, requested.variant),
            fallbackRef: resolved.ref,
            switchedAt: Date.now(),
            reason: cooling.reason ?? "transient",
          });
        } catch {
          // Never fail a request over model shaping.
        }
      }),
    );
    canSwap = true;
  } catch {
    console.warn(
      "[oc-studio] The host does not support the experimental.model.resolve hook; " +
        "same-provider model fallback applies to oc_delegate only.",
    );
  }
  return failovers;
}
