import type { ClientWorkspaceCommandSessionLike } from "./client-workspace.js";
import type { EffortMode, OcStudioConfig } from "./config.js";
import type { ModelInfoLike } from "./variants.js";
export declare const OC_EFFORT_COMMAND_NAME = "oc-effort";
export declare const OC_EFFORT_COMMAND_DESCRIPTION = "Set or inspect session effort: low, balanced, deep, or auto. Example: /oc-effort low";
/** Reads the effort mode from the first word of the command argument. */
export declare function parseEffortCommandArg(text?: string): EffortMode | undefined;
/** Structural view of one command definition accepted by the command editor. */
export interface CommandDefinitionLike {
    name: string;
    description?: string;
    execute: (input: {
        sessionID: string;
        prompt?: {
            text?: string;
        };
    }) => Promise<void>;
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
        get(input: {
            sessionID: string;
        }): Promise<unknown> | unknown;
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
/**
 * Persists the effort mode for a session and switches the session model to
 * the catalog-verified variant for that tier (or the resolved default variant
 * on `auto`, unpinning the base model when none resolves) on the session's
 * active model. Switching is best-effort: failures are reported as a
 * `warning` instead of throwing, mirroring the RPC `setEffort` contract.
 */
export declare function applyEffortMode(options: RegisterCommandsOptions, sessionID: string, mode: EffortMode): Promise<ApplyEffortResult>;
/**
 * Registers `/oc-effort` through the command editor. A recognized mode
 * persists the session effort, switches the session model, and notifies
 * `onStateChange` so the RPC layer can emit `state.updated`; anything else
 * reports the current effort. Returns the registered names.
 */
export declare function registerCommands(editor: CommandEditorLike, options: RegisterCommandsOptions): string[];
//# sourceMappingURL=commands.d.ts.map