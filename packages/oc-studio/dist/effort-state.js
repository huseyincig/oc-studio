import { mergeActiveWorkers } from "./active-workers.js";
import { isEffortMode, isEffortTier } from "./config.js";
import { clearCouncils, councilStorageKey, noteSeatRow } from "./creative-lab-council.js";
import { clearReferences } from "./delegation-references.js";
import { clearDelegationWorkerTracking } from "./delegation-workers.js";
import { ActivityStore, MAX_STATE_SESSIONS } from "./watchdog/activity-store.js";
import { WorkerActivityTracker } from "./worker-activity.js";
/** Maximum previews retained per session. */
export const MAX_RECENT_PREVIEWS = 20;
/** Storage key holding the effort mode for a session. */
export function effortStorageKey(sessionID) {
    return `effort:${sessionID}`;
}
function requireSessionID(sessionID, operation) {
    if (typeof sessionID !== "string" || sessionID.trim().length === 0) {
        throw new TypeError(`${operation} requires a non-empty sessionID.`);
    }
    return sessionID;
}
/**
 * Per-session effort state backed by host storage, with a synchronous cache,
 * active-worker tracking, and a bounded recent-preview history.
 */
export class EffortStateManager {
    storage;
    defaultMode;
    modes = new Map();
    generations = new Map();
    workers = new Map();
    previews = new Map();
    workerActivity = new WorkerActivityTracker();
    childSessions = new Set();
    sessions;
    sequence = 0;
    constructor(storage, defaultMode = "auto") {
        this.storage = storage ?? undefined;
        this.defaultMode = isEffortMode(defaultMode) ? defaultMode : "auto";
        this.sessions = new ActivityStore(this.storage, this.workerActivity, (id) => this.workers.has(id) || this.workerActivity.getDetails(id).length > 0, (id) => {
            this.modes.delete(id);
            this.generations.delete(id);
            this.previews.delete(id);
            this.workerActivity.clearSession(id);
        });
    }
    /** Restores the history and activity a previous instance stored for this session. */
    hydrateActivity(sessionID) {
        return this.sessions.hydrate(sessionID);
    }
    /** Writes what is still waiting to be persisted. */
    flushActivity() {
        return this.sessions.flush();
    }
    /** A finished child keeps its stored lock, but not its cached mode and previews. */
    dropChildCache(sessionID) {
        if (!this.childSessions.has(sessionID))
            return;
        this.modes.delete(sessionID);
        this.previews.delete(sessionID);
    }
    /** The configured fallback mode used when a session has no stored value. */
    getDefaultMode() {
        return this.defaultMode;
    }
    /** Best-effort read; undefined means it failed, not that the key is missing. */
    async readStorage(key) {
        try {
            return { value: await this.storage?.get(key) };
        }
        catch {
            return undefined;
        }
    }
    /** Best-effort write; rejects only so the caller knows to write again. */
    async writeStorage(key, value) {
        await this.storage?.set(key, value);
    }
    /** Reads the cached mode synchronously, falling back to the default. */
    getEffortSync(sessionID) {
        return this.modes.get(sessionID) ?? this.defaultMode;
    }
    /** Alias for {@link getEffortSync}. */
    getMode(sessionID) {
        return this.getEffortSync(sessionID);
    }
    /** Returns the cached explicit per-session mode, or undefined when unset. */
    getExplicitEffortSync(sessionID) {
        return this.modes.get(sessionID);
    }
    /**
     * Resolves an explicit per-session mode from cache or storage. Returns
     * undefined when the session has no user-set value, so the configured
     * default mode remains only a fallback instead of an explicit lock.
     */
    generationOf(sessionID) {
        return this.generations.get(sessionID) ?? 0;
    }
    bumpGeneration(sessionID) {
        // Never reused, so a read started before the entry was deleted stays stale.
        this.generations.set(sessionID, ++this.sequence);
    }
    async getExplicitEffort(sessionID) {
        const cached = this.modes.get(sessionID);
        if (cached !== undefined)
            return cached;
        if (!this.storage)
            return undefined;
        if (!this.generations.has(sessionID))
            this.bumpGeneration(sessionID);
        this.sessions.touch(sessionID);
        const generation = this.generationOf(sessionID);
        try {
            const stored = await this.storage.get(effortStorageKey(sessionID));
            if (this.generationOf(sessionID) !== generation) {
                return this.modes.get(sessionID);
            }
            if (isEffortMode(stored)) {
                this.modes.set(sessionID, stored);
                return stored;
            }
        }
        catch {
            // Storage is best-effort; a missing lock means no explicit mode.
            if (this.generationOf(sessionID) !== generation) {
                return this.modes.get(sessionID);
            }
        }
        return undefined;
    }
    /**
     * Resolves the stored mode from cache or storage. Invalid stored values
     * are ignored and the default mode is returned.
     */
    async getEffort(sessionID) {
        const explicit = await this.getExplicitEffort(sessionID);
        return explicit ?? this.defaultMode;
    }
    /** Alias for {@link getEffort}. */
    async getModeAsync(sessionID) {
        return this.getEffort(sessionID);
    }
    /** Primes the synchronous cache without touching storage. */
    setEffortSync(sessionID, mode) {
        requireSessionID(sessionID, "setEffortSync");
        if (!isEffortMode(mode)) {
            throw new TypeError(`Invalid effort mode: ${String(mode)}`);
        }
        this.modes.set(sessionID, mode);
        this.bumpGeneration(sessionID);
        this.recordActivity(sessionID, {
            kind: "effort",
            label: `Effort set to ${mode}`,
            status: mode,
        });
        return mode;
    }
    /** Sets and persists an explicit session mode, recording effort activity. */
    async setExplicitEffort(sessionID, mode) {
        return this.setEffort(sessionID, mode);
    }
    /**
     * Sets and persists the session mode. The cache is updated even when
     * storage is unavailable or fails, so the session keeps working offline.
     */
    async setEffort(sessionID, mode) {
        this.setEffortSync(sessionID, mode);
        if (this.storage) {
            try {
                await this.storage.set(effortStorageKey(sessionID), mode);
            }
            catch {
                // Keep the cached value; persistence is retried on the next change.
            }
        }
        return mode;
    }
    /** Alias for {@link setEffort}. */
    async setMode(sessionID, mode) {
        return this.setEffort(sessionID, mode);
    }
    /**
     * Resolves the effective tier synchronously: an explicit tier lock wins,
     * then the role default, then the configured default mode when it is a
     * tier, and finally `balanced`.
     */
    resolveTier(sessionID, roleDefault) {
        const explicit = this.modes.get(sessionID);
        if (isEffortTier(explicit))
            return explicit;
        if (isEffortTier(roleDefault))
            return roleDefault;
        if (isEffortTier(this.defaultMode))
            return this.defaultMode;
        return "balanced";
    }
    /** Async variant of {@link resolveTier} that loads stored state first. */
    async resolveTierAsync(sessionID, roleDefault) {
        await this.getEffort(sessionID);
        return this.resolveTier(sessionID, roleDefault);
    }
    /** Marks a worker (for example a delegated subagent session) as active. */
    addWorker(sessionID, workerID) {
        requireSessionID(sessionID, "addWorker");
        if (!workerID)
            return this.getActiveWorkers(sessionID);
        let set = this.workers.get(sessionID);
        if (!set) {
            set = new Set();
            this.workers.set(sessionID, set);
        }
        set.add(workerID);
        this.sessions.touch(sessionID);
        return this.getActiveWorkers(sessionID);
    }
    /** Alias for {@link addWorker}. */
    trackWorker(sessionID, workerID) {
        return this.addWorker(sessionID, workerID);
    }
    /** Removes a worker; empty sessions are dropped from the map. */
    removeWorker(sessionID, workerID) {
        requireSessionID(sessionID, "removeWorker");
        const set = this.workers.get(sessionID);
        if (set) {
            set.delete(workerID);
            if (set.size === 0)
                this.workers.delete(sessionID);
        }
        return this.getActiveWorkers(sessionID);
    }
    /** Returns the sorted ids of added workers and live running worker details. */
    getActiveWorkers(sessionID) {
        return mergeActiveWorkers(this.workers.get(sessionID), this.workerActivity.getDetails(sessionID));
    }
    /** Only the added keys, without those derived from worker details. */
    getExplicitWorkers(sessionID) {
        return [...(this.workers.get(sessionID) ?? [])].sort();
    }
    /** Returns the number of active workers, optionally for one session. */
    activeWorkerCount(sessionID) {
        const sessions = sessionID !== undefined
            ? [sessionID]
            : new Set([...this.workers.keys(), ...this.workerActivity.detailSessionIDs()]);
        return [...sessions].reduce((total, id) => total + this.getActiveWorkers(id).length, 0);
    }
    /**
     * Clears all active workers and details for a session, closing any
     * still-running history entry with the given terminal status.
     */
    clearWorkers(sessionID, status = "cancelled") {
        requireSessionID(sessionID, "clearWorkers");
        this.workers.delete(sessionID);
        const tracked = new Map([
            ...this.workerActivity.getWorkerHistory(sessionID).reverse(),
            ...this.workerActivity.getDetails(sessionID),
        ].map((detail) => [detail.id, detail]));
        for (const detail of tracked.values()) {
            const open = detail.status === "running" || detail.status === "stalled";
            if (open)
                this.removeWorkerDetail(sessionID, detail.id, { status });
        }
        this.workerActivity.clearDetails(sessionID);
        clearDelegationWorkerTracking(this, sessionID);
    }
    /** Creates or updates a worker detail entry for a session. */
    upsertWorkerDetail(sessionID, detail) {
        requireSessionID(sessionID, "upsertWorkerDetail");
        const details = this.workerActivity.upsertDetail(sessionID, detail);
        this.noteCouncilSeat(sessionID, detail.id);
        if (detail.childSessionID) {
            this.childSessions.add(detail.childSessionID);
            if (this.childSessions.size > MAX_STATE_SESSIONS) {
                this.childSessions.delete(this.childSessions.values().next().value);
            }
        }
        this.sessions.changed(sessionID);
        return details;
    }
    /** Removes one worker detail entry and returns the remaining details. */
    removeWorkerDetail(sessionID, workerID, patch) {
        requireSessionID(sessionID, "removeWorkerDetail");
        this.removeWorker(sessionID, workerID);
        const details = this.workerActivity.removeDetail(sessionID, workerID, patch);
        this.noteCouncilSeat(sessionID, workerID);
        this.sessions.changed(sessionID);
        return details;
    }
    noteCouncilSeat(sessionID, workerID) {
        const row = this.workerActivity.getWorkerHistory(sessionID).find((entry) => entry.id === workerID?.trim());
        if (row?.councilId)
            noteSeatRow(this, sessionID, row);
    }
    /** Returns a copy of the tracked worker details for a session. */
    getWorkerDetails(sessionID) {
        return this.workerActivity.getDetails(sessionID);
    }
    /** Returns a copy of bounded recent worker history, newest first. */
    getWorkerHistory(sessionID) {
        return this.workerActivity.getWorkerHistory(sessionID);
    }
    /** Records one bounded activity entry for a session (newest first). */
    recordActivity(sessionID, entry) {
        requireSessionID(sessionID, "recordActivity");
        const activity = this.workerActivity.record(sessionID, entry);
        this.sessions.changed(sessionID);
        return activity;
    }
    /** Returns a copy of the bounded activity feed, newest first. */
    getActivity(sessionID) {
        return this.workerActivity.getActivity(sessionID);
    }
    /**
     * Records a preview at the front of the session history, de-duplicating by
     * path/mode/compareWith and keeping at most {@link MAX_RECENT_PREVIEWS}.
     */
    addRecentPreview(sessionID, preview) {
        requireSessionID(sessionID, "addRecentPreview");
        const record = normalizePreview(preview);
        if (!record)
            return this.getRecentPreviews(sessionID);
        const existing = this.previews.get(sessionID) ?? [];
        const identity = (entry) => `${entry.path}|${entry.mode ?? ""}|${entry.compareWith ?? ""}`;
        const filtered = existing.filter((entry) => identity(entry) !== identity(record));
        const next = [record, ...filtered].slice(0, MAX_RECENT_PREVIEWS);
        this.previews.set(sessionID, next);
        this.recordActivity(sessionID, {
            kind: "preview",
            label: `Preview requested: ${record.path}`,
            path: record.path,
            ...(record.mode ? { status: record.mode } : {}),
            timestamp: record.requestedAt,
        });
        return [...next];
    }
    /** Alias for {@link addRecentPreview}. */
    recordPreview(sessionID, preview) {
        return this.addRecentPreview(sessionID, preview);
    }
    /** Returns a copy of the bounded recent-preview history, newest first. */
    getRecentPreviews(sessionID) {
        return [...(this.previews.get(sessionID) ?? [])];
    }
    /** Clears the recent-preview history for a session. */
    clearRecentPreviews(sessionID) {
        requireSessionID(sessionID, "clearRecentPreviews");
        this.previews.delete(sessionID);
    }
    /** Forgets all in-memory and stored state for a session. */
    async clearSession(sessionID) {
        requireSessionID(sessionID, "clearSession");
        this.bumpGeneration(sessionID);
        this.modes.delete(sessionID);
        this.workers.delete(sessionID);
        this.previews.delete(sessionID);
        this.workerActivity.clearSession(sessionID);
        clearDelegationWorkerTracking(this, sessionID);
        clearReferences(this, sessionID);
        this.childSessions.delete(sessionID);
        const forgotten = this.sessions.forget(sessionID);
        const pendingCouncils = clearCouncils(this, sessionID);
        this.generations.delete(sessionID);
        if (this.storage) {
            await pendingCouncils;
            for (const key of [effortStorageKey(sessionID), councilStorageKey(sessionID)]) {
                try {
                    await this.storage.remove(key);
                }
                catch {
                    // Best-effort cleanup only.
                }
            }
        }
        await forgotten;
        // A read that ran during the removal may have cached the old values again.
        this.modes.delete(sessionID);
        this.generations.delete(sessionID);
        this.workerActivity.clearSession(sessionID);
    }
    /** Returns a snapshot of the session state for RPC handlers. */
    snapshot(sessionID) {
        return {
            effortMode: this.getEffortSync(sessionID),
            activeWorkers: this.getActiveWorkers(sessionID),
            recentPreviews: this.getRecentPreviews(sessionID),
        };
    }
}
function normalizePreview(input) {
    if (typeof input === "string") {
        const path = input.trim();
        return path.length > 0 ? { path, requestedAt: new Date().toISOString() } : undefined;
    }
    if (!input || typeof input.path !== "string" || input.path.trim().length === 0) {
        return undefined;
    }
    const when = input.requestedAt instanceof Date
        ? input.requestedAt
        : typeof input.requestedAt === "number" || typeof input.requestedAt === "string"
            ? new Date(input.requestedAt)
            : new Date();
    const requestedAt = Number.isNaN(when.getTime()) ? new Date().toISOString() : when.toISOString();
    return {
        path: input.path.trim(),
        ...(input.mode ? { mode: input.mode } : {}),
        ...(input.compareWith ? { compareWith: input.compareWith } : {}),
        requestedAt,
    };
}
/** Creates an {@link EffortStateManager} bound to optional host storage. */
export function createEffortState(storage, defaultMode = "auto") {
    return new EffortStateManager(storage, defaultMode);
}
//# sourceMappingURL=effort-state.js.map