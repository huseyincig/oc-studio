import type { Plugin } from "@opencode/plugin";
import type { OcStudioConfig } from "./config.js";
import type { EffortStateManager } from "./effort-state.js";
import type { FailureClass } from "./failure-classifier.js";
import type { ModelCooldownStore } from "./model-fallback.js";
import type { ModelInfoLike } from "./variants.js";
export declare const MAX_SWITCHED_SESSIONS = 200;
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
export type FallbackChange = ActiveFallback & {
    active: boolean;
};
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
type SessionHost = Pick<Plugin.Context["session"], "hook"> & Partial<Pick<Plugin.Context["session"], "switchModel" | "get">>;
/** Registers both hooks; every handle is pushed at once so setup rollback sees it. */
export declare function registerModelFallbackHooks(session: SessionHost, options: ModelFallbackHookOptions, handles: RegistrationLike[]): Promise<ModelFallbackController>;
export {};
//# sourceMappingURL=model-fallback-hooks.d.ts.map