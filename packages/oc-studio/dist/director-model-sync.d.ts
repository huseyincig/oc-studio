import type { SwitchModelLike } from "./commands.js";
import type { OcStudioConfig } from "./config.js";
import type { EffortStateManager } from "./effort-state.js";
import type { ModelInfoLike } from "./variants.js";
export declare const MAX_ALIGNED_DIRECTOR_SESSIONS = 512;
export interface DirectorModelSyncOptions {
    ctx: {
        session: {
            get?(input: {
                sessionID: string;
            }): unknown;
            switchModel?(input: {
                sessionID: string;
                model: SwitchModelLike;
            }): unknown;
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
export type DirectorSyncResult = {
    outcome: "switched";
    model: string;
} | {
    outcome: "already-matched" | "not-applicable" | "failed";
};
/** Fail-open: a turn or an apply never breaks over this. */
export declare function syncDirectorSessionModel(options: DirectorModelSyncOptions, sessionID: string): Promise<DirectorSyncResult>;
/** One successful recovery per session, so later manual model choices are left alone. */
export declare class DirectorModelAlignment {
    private readonly options;
    private readonly aligned;
    private readonly pending;
    constructor(options: DirectorModelSyncOptions);
    alignOnce(sessionID: string): Promise<void>;
    /** After an explicit preset apply; runs after any recovery already in flight. */
    resync(sessionID: string): Promise<string | undefined>;
    forget(sessionID: string): void;
    private recover;
    private start;
    private mark;
    private unmark;
}
//# sourceMappingURL=director-model-sync.d.ts.map