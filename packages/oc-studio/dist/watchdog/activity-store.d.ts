/** Bounds per-session state (LRU) and lazily persists worker history and activity. */
import type { StorageLike } from "../effort-state.js";
import type { WorkerActivityTracker } from "../worker-activity.js";
export declare const MAX_STATE_SESSIONS = 200;
export declare function activityStorageKey(sessionID: string): string;
export declare class ActivityStore {
    private readonly storage;
    private readonly tracker;
    private readonly isBusy;
    private readonly evict;
    private readonly recent;
    private readonly timers;
    private readonly writes;
    private readonly hydrations;
    constructor(storage: StorageLike | undefined, tracker: WorkerActivityTracker, isBusy: (sessionID: string) => boolean, evict: (sessionID: string) => void);
    /** Marks a session as recently used; the oldest idle one leaves memory and storage past the cap. */
    touch(sessionID: string): void;
    changed(sessionID: string): void;
    /** Merges the stored records into memory once; a failed read is retried by the next call. */
    hydrate(sessionID: string): Promise<void>;
    flush(): Promise<void>;
    forget(sessionID: string): Promise<void>;
    private cancel;
    private persist;
    /** Writes and removals of one session run in order; failures are ignored. */
    private enqueue;
}
//# sourceMappingURL=activity-store.d.ts.map