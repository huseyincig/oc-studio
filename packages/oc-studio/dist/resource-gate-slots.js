export const MAX_QUEUED_JOBS = 32;
const EMIT_DELAY_MS = 250;
const WAIT_MS = { heavy: 15 * 60_000, krita: 5 * 60_000, static: 15 * 60_000 };
const TTL_MS = { heavy: 2 * 60 * 60_000, krita: 10 * 60_000, static: 2 * 60 * 60_000 };
const RECONNECT_GRACE_MS = 60_000;
/** Assumed until a hardware probe succeeds: serial work is safe on any machine. */
const SAFE_LIMIT = 1;
const KRITA_BUSY = "[oc-studio] Krita bridge is busy with another operation; retry after the active Krita task finishes.";
const STATIC_FULL = "[oc-studio] Too many static jobs are already queued; retry after an art-director job finishes.";
const EVICTED = "[oc-studio] Queued job cancelled: the session or tool call ended.";
const DISPOSED = "[oc-studio] Queued job cancelled: the plugin was disposed.";
export function createResourceSlots(options) {
    const active = new Set();
    const queues = { heavy: [], krita: [], static: [] };
    const queued = () => Object.values(queues).flat();
    const waitCounts = new Map();
    let heavyLimit;
    let staticLimit;
    let emitTimer;
    let disposed = false;
    const after = (ms, run) => {
        const timer = setTimeout(run, ms);
        timer.unref?.();
        return timer;
    };
    const changed = () => {
        if (disposed || emitTimer || !options.onChange)
            return;
        emitTimer = after(EMIT_DELAY_MS, () => {
            emitTimer = undefined;
            options.onChange?.();
        });
    };
    const activeCount = (pool) => [...active].filter((lease) => lease.pool === pool).length;
    const countWait = (sessionID, delta) => {
        const next = (waitCounts.get(sessionID) ?? 0) + delta;
        if (next > 0)
            waitCounts.set(sessionID, next);
        else
            waitCounts.delete(sessionID);
        if (next === (delta > 0 ? 1 : 0))
            options.onWaitChange?.(sessionID, delta > 0);
    };
    /** Takes a call out of its queue and lets its hook return. */
    const settle = (lease) => {
        const at = queues[lease.pool].indexOf(lease);
        if (at >= 0)
            queues[lease.pool].splice(at, 1);
        clearTimeout(lease.timer);
        if (lease.waiting) {
            lease.waiting = false;
            countWait(lease.sessionID, -1);
        }
        lease.resume?.();
    };
    /** Takes a call out of its queue and fails its hook, so it never runs unadmitted. */
    const refuse = (lease, message) => {
        delete lease.resume;
        settle(lease);
        lease.reject?.(new Error(message));
    };
    const release = (lease) => {
        if (!active.delete(lease))
            return;
        clearTimeout(lease.timer);
        pump(lease.pool);
        changed();
    };
    const expireIn = (lease, ms) => {
        clearTimeout(lease.timer);
        lease.expiresAt = Date.now() + ms;
        lease.timer = after(ms, () => release(lease));
    };
    const grant = (lease) => {
        settle(lease);
        active.add(lease);
        expireIn(lease, TTL_MS[lease.pool]);
        changed();
    };
    function pump(pool) {
        const limit = pool === "krita" ? 1 : pool === "heavy" ? heavyLimit : staticLimit;
        while (!disposed && limit !== undefined && queues[pool].length > 0 && activeCount(pool) < limit) {
            grant(queues[pool][0]);
        }
    }
    const refreshLimits = () => {
        void Promise.resolve()
            .then(() => options.hardware.limits())
            .then((limits) => {
            if (disposed)
                return;
            if (heavyLimit !== limits.maxHeavyConcurrentJobs || staticLimit !== limits.maxParallelStaticJobs) {
                heavyLimit = limits.maxHeavyConcurrentJobs;
                staticLimit = limits.maxParallelStaticJobs;
                changed();
            }
            pump("heavy");
            pump("static");
        }, () => {
            if (disposed)
                return;
            if (heavyLimit === undefined) {
                heavyLimit = SAFE_LIMIT;
                staticLimit = SAFE_LIMIT;
                changed();
            }
            pump("heavy");
            pump("static");
        });
    };
    /** Krita takes one operation at a time, so an overdue waiter is refused rather than overlapped. */
    const mustRefuse = (lease) => lease.pool === "krita" && activeCount("krita") > 0;
    return {
        active,
        release,
        acquire(lease) {
            if (disposed)
                return Promise.resolve();
            if (lease.pool !== "krita")
                refreshLimits();
            if (queues[lease.pool].length >= MAX_QUEUED_JOBS) {
                if (lease.pool === "static")
                    return Promise.reject(new Error(STATIC_FULL));
                if (mustRefuse(lease))
                    return Promise.reject(new Error(KRITA_BUSY));
                grant(lease);
                return Promise.resolve();
            }
            return new Promise((resolve, reject) => {
                lease.resume = resolve;
                lease.reject = reject;
                lease.timer = after(WAIT_MS[lease.pool], () => {
                    if (!mustRefuse(lease))
                        return grant(lease);
                    refuse(lease, KRITA_BUSY);
                    changed();
                });
                queues[lease.pool].push(lease);
                pump(lease.pool);
                if (queues[lease.pool].includes(lease)) {
                    lease.waiting = true;
                    countWait(lease.sessionID, 1);
                    changed();
                }
            });
        },
        /** Evict before releasing, so a freed slot cannot go to a dead waiter. */
        evict(matches) {
            const dead = queued().filter(matches);
            for (const lease of dead)
                refuse(lease, EVICTED);
            if (dead.length > 0)
                changed();
        },
        releaseWhere(matches) {
            for (const lease of [...active])
                if (matches(lease))
                    release(lease);
        },
        /** Restarts the TTL of leases the host just showed to be still running. */
        renew(matches) {
            for (const lease of active)
                if (matches(lease))
                    expireIn(lease, TTL_MS[lease.pool]);
        },
        /** A background shell may have exited unheard, so its slot gets only a short grace. */
        onReconnect() {
            for (const lease of [...active]) {
                // A static lease has no shell to lose; its child session settles it.
                if (!lease.background || lease.pool === "static")
                    continue;
                const left = Math.min((lease.expiresAt ?? 0) - Date.now(), RECONNECT_GRACE_MS);
                if (left <= 0)
                    release(lease);
                else
                    expireIn(lease, left);
            }
        },
        snapshot() {
            if (!disposed)
                refreshLimits();
            return {
                heavy: {
                    active: activeCount("heavy"),
                    queued: queues.heavy.length,
                    ...(heavyLimit !== undefined ? { limit: heavyLimit } : {}),
                },
                krita: { active: activeCount("krita"), queued: queues.krita.length, limit: 1 },
                static: {
                    // The worker tracker also counts launches still waiting for a slot.
                    active: Math.max(0, (options.getStaticActive?.() ?? 0) - queues.static.length),
                    ...(staticLimit !== undefined ? { limit: staticLimit } : {}),
                },
            };
        },
        dispose() {
            disposed = true;
            for (const lease of queued())
                refuse(lease, DISPOSED);
            for (const lease of active)
                clearTimeout(lease.timer);
            active.clear();
            clearTimeout(emitTimer);
        },
    };
}
//# sourceMappingURL=resource-gate-slots.js.map