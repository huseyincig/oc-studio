/** Bounds per-session state (LRU) and lazily persists worker history and activity. */
import type { StorageLike } from "../effort-state.js";
import { mergeSessionRecords } from "../worker-activity.js";
import type { WorkerActivityTracker } from "../worker-activity.js";

export const MAX_STATE_SESSIONS = 200;
const PERSIST_DELAY_MS = 1_000;

export function activityStorageKey(sessionID: string): string {
  return `oc-studio:activity:v1:${sessionID}`;
}

export class ActivityStore {
  private readonly recent = new Set<string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly writes = new Map<string, Promise<void>>();
  private readonly hydrations = new Map<string, Promise<void>>();

  constructor(
    private readonly storage: StorageLike | undefined,
    private readonly tracker: WorkerActivityTracker,
    private readonly isBusy: (sessionID: string) => boolean,
    private readonly evict: (sessionID: string) => void,
  ) {}

  /** Marks a session as recently used; the oldest idle one leaves memory and storage past the cap. */
  touch(sessionID: string): void {
    this.recent.delete(sessionID);
    this.recent.add(sessionID);
    if (this.recent.size <= MAX_STATE_SESSIONS) return;
    for (const old of this.recent) {
      if (old === sessionID || this.isBusy(old)) continue;
      void this.forget(old);
      this.evict(old);
      return;
    }
  }

  changed(sessionID: string): void {
    this.touch(sessionID);
    if (!this.storage || this.timers.has(sessionID)) return;
    const timer = setTimeout(() => void this.persist(sessionID), PERSIST_DELAY_MS);
    timer.unref?.();
    this.timers.set(sessionID, timer);
  }

  /** Merges the stored records into memory once; a failed read is retried by the next call. */
  hydrate(sessionID: string): Promise<void> {
    const storage = this.storage;
    if (!storage || !sessionID) return Promise.resolve();
    const known = this.hydrations.get(sessionID);
    if (known) return known;
    this.touch(sessionID);
    const pending: Promise<void> = Promise.resolve()
      .then(() => storage.get(activityStorageKey(sessionID)))
      .then(
        (stored) => {
          if (this.hydrations.get(sessionID) === pending) this.tracker.restore(sessionID, stored);
        },
        () => void this.hydrations.delete(sessionID),
      );
    this.hydrations.set(sessionID, pending);
    return pending;
  }

  async flush(): Promise<void> {
    for (const sessionID of [...this.timers.keys()]) void this.persist(sessionID);
    await Promise.all([...this.writes.values()]);
  }

  forget(sessionID: string): Promise<void> {
    this.cancel(sessionID);
    this.recent.delete(sessionID);
    this.hydrations.delete(sessionID);
    return this.enqueue(sessionID, async () => this.storage?.remove(activityStorageKey(sessionID)));
  }

  private cancel(sessionID: string): void {
    clearTimeout(this.timers.get(sessionID));
    this.timers.delete(sessionID);
  }

  private persist(sessionID: string): Promise<void> {
    this.cancel(sessionID);
    const storage = this.storage;
    const current = this.tracker.records(sessionID);
    if (!storage || !current) return Promise.resolve();
    const key = activityStorageKey(sessionID);
    // Read first, so a write never clobbers records from before a reload.
    return this.enqueue(sessionID, async () =>
      storage.set(key, mergeSessionRecords(current, await storage.get(key))));
  }

  /** Writes and removals of one session run in order; failures are ignored. */
  private enqueue(sessionID: string, operation: () => Promise<unknown>): Promise<void> {
    const next: Promise<void> = (this.writes.get(sessionID) ?? Promise.resolve())
      .then(operation)
      .then(() => {}, () => {})
      .then(() => {
        if (this.writes.get(sessionID) === next) this.writes.delete(sessionID);
      });
    this.writes.set(sessionID, next);
    return next;
  }
}
