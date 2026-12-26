import { injectCommandTurn } from "./client-workspace.js";
import type { ClientWorkspaceCommandSessionLike } from "./client-workspace.js";
import { isEffortMode, isEffortTier } from "./config.js";
import type { EffortMode, OcStudioConfig } from "./config.js";
import { findModelInfo, resolveModelRefParts } from "./delegation.js";
import { variantsMapForModel } from "./model-fallback.js";
import { formatModelRef, resolveEffortVariant } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

export const OC_EFFORT_COMMAND_NAME = "oc-effort";
export const OC_EFFORT_COMMAND_DESCRIPTION = "Set or inspect session effort: low, balanced, deep, or auto. Example: /oc-effort low";

/** Reads the effort mode from the first word of the command argument. */
export function parseEffortCommandArg(text?: string): EffortMode | undefined {
  const token = text?.trim().split(/\s+/, 1)[0]?.toLowerCase();
  return isEffortMode(token) ? token : undefined;
}

/** Structural view of one command definition accepted by the command editor. */
export interface CommandDefinitionLike {
  name: string;
  description?: string;
  execute: (input: { sessionID: string; prompt?: { text?: string } }) => Promise<void>;
}

/** Structural view of the host command editor used during transforms. */
export interface CommandEditorLike {
  add(definition: CommandDefinitionLike): void;
}

/** Minimal effort writer surface; the real manager exposes `setEffort`. */
export interface CommandEffortStateLike {
  setEffort?(sessionID: string, mode: EffortMode): Promise<unknown> | unknown;
  set?(sessionID: string, mode: EffortMode): Promise<unknown> | unknown;
  setEffortSync?(sessionID: string, mode: EffortMode): EffortMode | string;
  getEffort?(sessionID: string): Promise<EffortMode | string> | EffortMode | string;
}

/** Model object accepted by `ctx.session.switchModel`. */
export interface SwitchModelLike {
  id: string;
  providerID: string;
  variant?: string;
}

/** Minimal host session surface needed by the effort commands. */
export interface CommandContextLike {
  session: {
    get(input: { sessionID: string }): Promise<unknown> | unknown;
    switchModel(input: {
      sessionID: string;
      model: SwitchModelLike;
    }): Promise<unknown> | unknown;
    synthetic?: ClientWorkspaceCommandSessionLike["synthetic"];
    prompt?: ClientWorkspaceCommandSessionLike["prompt"];
  };
}

/** Options accepted by {@link registerCommands} and {@link applyEffortMode}. */
export interface RegisterCommandsOptions {
  ctx: CommandContextLike;
  config?: OcStudioConfig;
  /** Live config source; takes precedence over `config`. */
  getConfig?: () => OcStudioConfig;
  effortState: CommandEffortStateLike;
  getModelCatalog?: () => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>;
  onStateChange?: (sessionID: string) => void | Promise<void>;
}

/** Result returned by {@link applyEffortMode}. */
export interface ApplyEffortResult {
  effortMode: EffortMode;
  appliedModel?: string;
  warning?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const pendingEffortModes = new Map<string, Promise<void>>();

function serializePerSession<T>(sessionID: string, task: () => Promise<T>): Promise<T> {
  const previous = pendingEffortModes.get(sessionID) ?? Promise.resolve();
  const run = previous.then(task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  pendingEffortModes.set(sessionID, settled);
  void settled.then(() => {
    if (pendingEffortModes.get(sessionID) === settled) pendingEffortModes.delete(sessionID);
  });
  return run;
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split(/\r?\n/)[0]?.slice(0, 200) ?? message;
}

async function writeEffort(
  effortState: CommandEffortStateLike,
  sessionID: string,
  mode: EffortMode,
): Promise<void> {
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

async function sessionModelOf(
  ctx: CommandContextLike,
  sessionID: string,
): Promise<{ providerID: string; modelID: string } | undefined> {
  const result: unknown = await ctx.session.get({ sessionID });
  if (!isRecord(result)) return undefined;
  const info = isRecord(result.data) ? result.data : result;
  return resolveModelRefParts(info.model);
}

async function loadCatalogSafe(
  getModelCatalog: RegisterCommandsOptions["getModelCatalog"],
): Promise<ModelInfoLike[]> {
  if (typeof getModelCatalog !== "function") return [];
  try {
    const catalog = await getModelCatalog();
    if (!Array.isArray(catalog)) return [];
    return catalog.filter((entry) => isRecord(entry));
  } catch {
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
export async function applyEffortMode(
  options: RegisterCommandsOptions,
  sessionID: string,
  mode: EffortMode,
): Promise<ApplyEffortResult> {
  if (!isEffortMode(mode)) {
    throw new TypeError(`Invalid effort mode: ${String(mode)}`);
  }
  return serializePerSession(sessionID, () => applyEffortModeSerialized(options, sessionID, mode));
}

async function applyEffortModeSerialized(
  options: RegisterCommandsOptions,
  sessionID: string,
  mode: EffortMode,
): Promise<ApplyEffortResult> {
  await writeEffort(options.effortState, sessionID, mode);

  let warning: string | undefined;
  let appliedModel: string | undefined;
  try {
    const base = await sessionModelOf(options.ctx, sessionID);
    if (!base || base.providerID.length === 0) {
      if (mode !== "auto") {
        warning = "No active session model is available to switch; effort lock recorded only.";
      }
    } else {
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
      const variant = resolveEffortVariant(
        findModelInfo(catalog, base),
        tier,
        director ? variantsMapForModel(director, base) : undefined,
      );
      const model: SwitchModelLike = {
        id: base.modelID,
        providerID: base.providerID,
        ...(variant ? { variant } : {}),
      };
      await options.ctx.session.switchModel({ sessionID, model });
      appliedModel = formatModelRef(base.providerID, base.modelID, variant);
    }
  } catch (error) {
    warning = `Could not switch the session model for effort "${mode}": ${errorMessage(error)}`;
  }
  return {
    effortMode: mode,
    ...(appliedModel ? { appliedModel } : {}),
    ...(warning ? { warning } : {}),
  };
}

/** Reports the current effort and usage; reporting failures are not command failures. */
async function reportEffort(options: RegisterCommandsOptions, sessionID: string): Promise<void> {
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
  } catch (error) {
    console.warn(`[oc-studio] Could not report session effort: ${errorMessage(error)}`);
  }
}

/**
 * Registers `/oc-effort` through the command editor. A recognized mode
 * persists the session effort, switches the session model, and notifies
 * `onStateChange` so the RPC layer can emit `state.updated`; anything else
 * reports the current effort. Returns the registered names.
 */
export function registerCommands(
  editor: CommandEditorLike,
  options: RegisterCommandsOptions,
): string[] {
  editor.add({
    name: OC_EFFORT_COMMAND_NAME,
    description: OC_EFFORT_COMMAND_DESCRIPTION,
    execute: async ({ sessionID, prompt }): Promise<void> => {
      const mode = parseEffortCommandArg(prompt?.text);
      if (!mode) return reportEffort(options, sessionID);
      await applyEffortMode(options, sessionID, mode);
      await options.onStateChange?.(sessionID);
    },
  });
  return [OC_EFFORT_COMMAND_NAME];
}
