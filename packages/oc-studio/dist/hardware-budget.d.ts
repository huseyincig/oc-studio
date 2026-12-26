/** Machine-wide concurrency advice for delegated work. Soft limits: nothing here blocks a launch. */
import type { OcStudioConfig } from "./config.js";
import type { ContextHook } from "./delegation-types.js";
import type { DoctorDeps } from "./doctor/doctor-types.js";
import type { HardwareTier } from "./hardware-config.js";
export interface HardwareLimits {
    tier: HardwareTier;
    maxHeavyConcurrentJobs: number;
    hyperframesConcurrency: number;
    maxParallelStaticJobs: number;
}
export interface HardwareBudget {
    limits(): Promise<HardwareLimits>;
    /** Synchronous so launch bookkeeping stays atomic; undefined until `limits()` has resolved once. */
    workerLine(role: string, activeHeavyCount: number): string | undefined;
    withDirectorHint(baseHook: ContextHook): ContextHook;
}
export interface HardwareBudgetOptions {
    deps: DoctorDeps;
    getConfig: () => OcStudioConfig;
    signal?: AbortSignal;
}
export declare function createHardwareBudget(options: HardwareBudgetOptions): HardwareBudget;
//# sourceMappingURL=hardware-budget.d.ts.map