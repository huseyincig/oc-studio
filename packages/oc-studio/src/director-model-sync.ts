/** Keeps a root director session on the director role's configured model and variant. */
import { isAutomationSessionID } from "./automation-session.js";
import type { SwitchModelLike } from "./commands.js";
import { isEffortTier } from "./config.js";
import type { OcStudioConfig } from "./config.js";
import { findModelInfo, pinnedVariantOf, resolveModelRefParts } from "./delegation-models.js";
import type { EffortStateManager } from "./effort-state.js";
import { hasExactCatalogModel, variantsMapForModel } from "./model-fallback.js";
import { formatModelRef, parseModelRef, resolveEffortVariant } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

export const MAX_ALIGNED_DIRECTOR_SESSIONS = 512;

const alignedKey = (sessionID: string): string => `director-model-aligned:${sessionID}`;

export interface DirectorModelSyncOptions {
  ctx: {
    session: {
      get?(input: { sessionID: string }): unknown;
      switchModel?(input: { sessionID: string; model: SwitchModelLike }): unknown;
    };
  };
  getConfig: () => OcStudioConfig;
  effortState: Pick<EffortStateManager, "getExplicitEffort">;
  getModelCatalog: () => Promise<ModelInfoLike[]>;
  emitState: (sessionID: string) => Promise<void>;
  /** Remembers aligned sessions across plugin reloads. */
  storage?: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
  };
}

export type DirectorSyncResult =
  | { outcome: "switched"; model: string }
  | { outcome: "already-matched" | "not-applicable" | "failed" };

const NOT_APPLICABLE: DirectorSyncResult = { outcome: "not-applicable" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function directorIdOf(config: OcStudioConfig): string {
  return config.global.directorId?.trim() || "creative-director";
}

/**
 * The configured primary only: cooldowns are temporary and the request hooks handle
 * them, while a session model switch persists.
 */
async function resolveDirectorModel(
  options: DirectorModelSyncOptions,
  sessionID: string,
): Promise<SwitchModelLike | undefined> {
  const config = options.getConfig();
  const director = config.roles[directorIdOf(config)];
  const base = parseModelRef(director?.model);
  if (!director || director.disabled === true || !base?.providerID) return undefined;
  const catalog = await options.getModelCatalog();
  if (!hasExactCatalogModel(catalog, base.providerID, base.modelID)) return undefined;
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

function sameModel(current: unknown, target: SwitchModelLike): boolean {
  const parts = resolveModelRefParts(current);
  const chosen = (variant?: string): string => (variant && variant !== "default" ? variant : "");
  return parts?.providerID === target.providerID && parts.modelID === target.id &&
    chosen(parts.variant) === chosen(target.variant);
}

/** Fail-open: a turn or an apply never breaks over this. */
export async function syncDirectorSessionModel(
  options: DirectorModelSyncOptions,
  sessionID: string,
): Promise<DirectorSyncResult> {
  if (!sessionID || isAutomationSessionID(sessionID)) return NOT_APPLICABLE;
  let switched: string;
  try {
    const { session } = options.ctx;
    if (!session.get || !session.switchModel) return NOT_APPLICABLE;
    const raw = await session.get({ sessionID });
    if (!isRecord(raw)) return NOT_APPLICABLE;
    const info = isRecord(raw.data) ? raw.data : raw;
    if (info.parentID || info.agent !== directorIdOf(options.getConfig())) return NOT_APPLICABLE;
    const model = await resolveDirectorModel(options, sessionID);
    if (!model) return NOT_APPLICABLE;
    if (sameModel(info.model, model)) return { outcome: "already-matched" };
    await session.switchModel({ sessionID, model });
    switched = formatModelRef(model.providerID, model.id, model.variant);
  } catch {
    return { outcome: "failed" };
  }
  // The switch stands even if the sidebar refresh does not.
  await options.emitState(sessionID).catch(() => undefined);
  return { outcome: "switched", model: switched };
}

/** One successful recovery per session, so later manual model choices are left alone. */
export class DirectorModelAlignment {
  private readonly aligned = new Set<string>();
  private readonly pending = new Map<string, Promise<DirectorSyncResult>>();

  constructor(private readonly options: DirectorModelSyncOptions) {}

  async alignOnce(sessionID: string): Promise<void> {
    if (this.aligned.has(sessionID)) return;
    await (this.pending.get(sessionID) ?? this.start(sessionID, () => this.recover(sessionID)));
  }

  /** After an explicit preset apply; runs after any recovery already in flight. */
  async resync(sessionID: string): Promise<string | undefined> {
    const previous = this.pending.get(sessionID);
    const result = await this.start(sessionID, async () => {
      await previous;
      await this.unmark(sessionID);
      return syncDirectorSessionModel(this.options, sessionID);
    });
    return result.outcome === "switched" ? result.model : undefined;
  }

  forget(sessionID: string): void {
    this.pending.delete(sessionID);
    void this.unmark(sessionID);
  }

  private async recover(sessionID: string): Promise<DirectorSyncResult> {
    try {
      if (await this.options.storage?.get(alignedKey(sessionID))) return { outcome: "already-matched" };
    } catch {
      // Unknown history: leave the model alone and ask again on the next prompt.
      return { outcome: "failed" };
    }
    return syncDirectorSessionModel(this.options, sessionID);
  }

  private start(sessionID: string, task: () => Promise<DirectorSyncResult>): Promise<DirectorSyncResult> {
    const run = task();
    const current: Promise<DirectorSyncResult> = run.then(async (result) => {
      // forget() or a newer call takes the entry away, and with it the right to mark.
      if (this.pending.get(sessionID) !== current) return result;
      if (result.outcome === "switched" || result.outcome === "already-matched") await this.mark(sessionID);
      return result;
    });
    this.pending.set(sessionID, current);
    const release = (): void => {
      if (this.pending.get(sessionID) === current) this.pending.delete(sessionID);
    };
    void current.then(release, release);
    return current;
  }

  private async mark(sessionID: string): Promise<void> {
    this.aligned.add(sessionID);
    if (this.aligned.size > MAX_ALIGNED_DIRECTOR_SESSIONS) this.aligned.delete(this.aligned.values().next().value!);
    // Without storage the marker still holds until the plugin reloads.
    await this.options.storage?.set(alignedKey(sessionID), true).catch(() => undefined);
  }

  private async unmark(sessionID: string): Promise<void> {
    this.aligned.delete(sessionID);
    await this.options.storage?.remove(alignedKey(sessionID)).catch(() => undefined);
  }
}
