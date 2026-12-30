import type { OcStudioConfig } from "./config.js";
import type { ModelOption, SetRoleModelInput, SetRoleModelOutput } from "./rpc-role-models.js";
import type { ModelInfoLike } from "./variants.js";
export declare const MAX_LISTED_MODELS = 500;
export interface RoleModelTimeouts {
    catalogMs?: number;
    liveMs?: number;
    lockWaitMs?: number;
}
/** A role's state in one config file before the last save, for a one-step revert. */
interface RoleSnapshot {
    hadRoleObj: boolean;
    hadModel: boolean;
    model: unknown;
    hadVariantsByEffort: boolean;
    variantsByEffort: unknown;
    savedModel: string;
    savedVariantsByEffort: unknown;
}
/** State kept by one writer instance across requests. */
export interface RoleModelState {
    /** Keyed by target path and role id, oldest first. */
    snapshots: Map<string, RoleSnapshot>;
    reloadFailed: boolean;
    /** Settles once every earlier request has taken its place in the write queue. */
    turn: Promise<unknown>;
}
export declare function createRoleModelState(): RoleModelState;
export interface RoleModelWriterOptions {
    state: RoleModelState;
    timeouts?: RoleModelTimeouts;
    /** The location the running plugin loads its config from. */
    workspaceDir: string;
    sessionWorkspace: string;
    packageRoot?: string;
    pluginOptions?: unknown;
    getConfig: () => OcStudioConfig;
    getModelCatalog: () => Promise<ModelInfoLike[]>;
    reloadConfig?: () => void;
    reloadAgent?: () => Promise<void>;
    syncDirectorSession?: (sessionID: string) => Promise<unknown>;
    emitState: (sessionID: string) => Promise<void>;
}
/** Every catalog entry that `setRoleModel` would accept, deduplicated and sorted. */
export declare function toModelOptions(catalog: readonly ModelInfoLike[]): ModelOption[];
/** Never rejects: every refusal and failure is reported as `ok: false`. */
export declare function setSingleRoleModel(input: SetRoleModelInput, options: RoleModelWriterOptions): Promise<SetRoleModelOutput>;
export {};
//# sourceMappingURL=role-model-writer.d.ts.map