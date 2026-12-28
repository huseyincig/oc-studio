/** Leases, FIFO queues and hardware limits behind the resource gate. */
import type { HardwareBudget } from "./hardware-budget.js";
import type { ResourcePool } from "./resource-gate-classify.js";
import type { ResourceGateSnapshot } from "./rpc-resource-gate.js";
export declare const MAX_QUEUED_JOBS = 32;
export interface Lease {
    pool: ResourcePool;
    sessionID: string;
    callID: string;
    codemode: boolean;
    command?: string;
    requestedAt: number;
    /** Outlives its turn; only the shell ending (or the TTL) releases it. */
    background?: boolean;
    shellID?: string;
    /** The delegated session a static lease is waiting on. */
    childSessionID?: string;
    timer?: ReturnType<typeof setTimeout>;
    expiresAt?: number;
    waiting?: boolean;
    resume?: () => void;
    reject?: (error: Error) => void;
}
export interface ResourceSlotOptions {
    hardware: {
        limits(): Promise<Pick<Awaited<ReturnType<HardwareBudget["limits"]>>, "maxHeavyConcurrentJobs" | "maxParallelStaticJobs">>;
    };
    /** Called only when a session starts or stops having queued calls. */
    onWaitChange?: (sessionID: string, waiting: boolean) => void;
    onChange?: () => void;
    getStaticActive?: () => number;
}
export declare function createResourceSlots(options: ResourceSlotOptions): {
    active: Set<Lease>;
    release: (lease: Lease) => void;
    acquire(lease: Lease): Promise<void>;
    /** Evict before releasing, so a freed slot cannot go to a dead waiter. */
    evict(matches: (lease: Lease) => boolean): void;
    releaseWhere(matches: (lease: Lease) => boolean): void;
    /** Restarts the TTL of leases the host just showed to be still running. */
    renew(matches: (lease: Lease) => boolean): void;
    /** A background shell may have exited unheard, so its slot gets only a short grace. */
    onReconnect(): void;
    snapshot(): ResourceGateSnapshot;
    dispose(): void;
};
//# sourceMappingURL=resource-gate-slots.d.ts.map