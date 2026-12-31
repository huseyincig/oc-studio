/** Connects the resilience, continuity, fallback, lease and telemetry modules to the live server. */
import type { Plugin } from "@opencode/plugin";
import type { OcStudioConfig } from "./config.js";
import type { AfterExecuteHook, BeforeExecuteEventLike, BeforeExecuteHook } from "./delegation-types.js";
import type { EffortStateManager, StorageLike } from "./effort-state.js";
import type { HardwareBudget } from "./hardware-budget.js";
import { registerModelFallbackHooks } from "./model-fallback-hooks.js";
import type { ModelCooldownStore } from "./model-fallback.js";
import type { CampaignContinuityStatus, FallbackStatus } from "./rpc-telemetry.js";
import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import type { ModelInfoLike } from "./variants.js";
import type { WorkerCompletionInfo, WorkerInterruptionInfo, WorkerWatchdog } from "./worker-watchdog.js";
interface RegistrationLike {
    dispose: () => Promise<void> | void;
}
export interface StudioRuntimeOptions {
    ctx: Plugin.Context;
    getConfig: () => OcStudioConfig;
    effortState: EffortStateManager;
    storage: StorageLike;
    workspaceDir: string;
    cooldowns: ModelCooldownStore;
    hardware: HardwareBudget;
    getModelCatalog: () => Promise<ModelInfoLike[]>;
    getStaticActive: () => number;
    signal: AbortSignal;
    emitState: (sessionID: string) => Promise<void>;
    emitWorker: (event: WorkerUpdatedEvent) => Promise<void>;
    onGateChange: () => void;
    /** A child whose terminal event was lost, confirmed finished by reconciliation. */
    onChildSettled?: (childSessionID: string, outcome: "completed" | "interrupted") => void;
    onChildBound?: (parentID: string, callID: string, childID: string) => void;
    /** A launch refused after the delegation hook ran, which gets no `execute.after`. */
    onLaunchRefused?: (event: BeforeExecuteEventLike) => void;
    /** A session is about to go idle with no background work left; awaited, so it must be bounded. */
    onIdle?: (sessionID: string) => Promise<void>;
}
export declare function createStudioRuntime(options: StudioRuntimeOptions): {
    onWorkerChange: (event: WorkerUpdatedEvent) => Promise<void>;
    leaseTouches: (directory: string) => boolean;
    wrapBefore: (base: BeforeExecuteHook) => BeforeExecuteHook;
    wrapAfter: (base: AfterExecuteHook) => AfterExecuteHook;
    registerHooks(delegation: Omit<Parameters<typeof registerModelFallbackHooks>[1], "onFallbackChange" | "onSameProviderFallback" | "onPrimaryRequest">, handles: RegistrationLike[]): Promise<void>;
    handlerOptions: {
        getResourceGateSnapshot: () => {
            heavy: {
                active: number;
                queued: number;
                limit?: number;
            };
            krita: {
                active: number;
                queued: number;
                limit: number;
            };
            static: {
                active: number;
                limit?: number;
            };
            activeWrites?: import("./rpc-resource-gate.js").ActiveWrite[];
        };
        getSessionUsage: (sessionID: string) => import("./worker-watchdog.js").SessionUsage | undefined;
        getSessionLoadedSkills: (sessionID: string) => string[] | undefined;
        getFallbackStatus: (sessionID: string) => FallbackStatus | undefined;
        getContinuitySnapshot: (sessionID: string, resolvedDir?: string) => Promise<CampaignContinuityStatus | undefined>;
    };
    watchdogOptions: {
        onChildBoundByCall: (parentID: string, callID: string, childID: string) => void;
        onWorkerCompleted: (info: WorkerCompletionInfo) => undefined;
        onWorkerInterrupted: (info: WorkerInterruptionInfo) => void;
        preserveRecoveryEntries: boolean;
    };
    lifecycleOptions: {
        onEvent: (event: {
            type: string;
            data?: unknown;
        }) => void;
        onReconnect: () => void;
        onChildBoundByCall: (parentID: string, callID: string, childID: string) => void;
        onExecutionStarted: (sessionID: string) => void;
        onTerminalSession: (sessionID: string, status: "completed" | "failed" | "interrupted", event: {
            data?: unknown;
        }) => void;
        onSessionDeleted: (sessionID: string) => void;
    };
    refreshMcps: () => Promise<void>;
    /** Startup recovery; runs in the background so setup never waits on it. */
    start(supervisor: WorkerWatchdog): void;
    dispose(): Promise<void>;
};
export type StudioRuntime = ReturnType<typeof createStudioRuntime>;
export {};
//# sourceMappingURL=studio-runtime-wiring.d.ts.map