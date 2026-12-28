/** Leases, FIFO queues and hardware limits behind the resource gate. */
import type { HardwareBudget } from "./hardware-budget.js";
import type { ResourcePool } from "./resource-gate-classify.js";
import type { ResourceGateSnapshot } from "./rpc-resource-gate.js";

export const MAX_QUEUED_JOBS = 32;
const EMIT_DELAY_MS = 250;
const WAIT_MS = { heavy: 15 * 60_000, krita: 5 * 60_000, static: 15 * 60_000 } as const;
const TTL_MS = { heavy: 2 * 60 * 60_000, krita: 10 * 60_000, static: 2 * 60 * 60_000 } as const;
const RECONNECT_GRACE_MS = 60_000;
/** Assumed until a hardware probe succeeds: serial work is safe on any machine. */
const SAFE_LIMIT = 1;
const KRITA_BUSY =
  "[oc-studio] Krita bridge is busy with another operation; retry after the active Krita task finishes.";
const STATIC_FULL = "[oc-studio] Too many static jobs are already queued; retry after an art-director job finishes.";
const EVICTED = "[oc-studio] Queued job cancelled: the session or tool call ended.";
const DISPOSED = "[oc-studio] Queued job cancelled: the plugin was disposed.";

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

export function createResourceSlots(options: ResourceSlotOptions) {
  const active = new Set<Lease>();
  const queues: Record<ResourcePool, Lease[]> = { heavy: [], krita: [], static: [] };
  const queued = (): Lease[] => Object.values(queues).flat();
  const waitCounts = new Map<string, number>();
  let heavyLimit: number | undefined;
  let staticLimit: number | undefined;
  let emitTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const after = (ms: number, run: () => void): ReturnType<typeof setTimeout> => {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    return timer;
  };
  const changed = (): void => {
    if (disposed || emitTimer || !options.onChange) return;
    emitTimer = after(EMIT_DELAY_MS, () => {
      emitTimer = undefined;
      options.onChange?.();
    });
  };
  const activeCount = (pool: ResourcePool): number => [...active].filter((lease) => lease.pool === pool).length;

  const countWait = (sessionID: string, delta: 1 | -1): void => {
    const next = (waitCounts.get(sessionID) ?? 0) + delta;
    if (next > 0) waitCounts.set(sessionID, next);
    else waitCounts.delete(sessionID);
    if (next === (delta > 0 ? 1 : 0)) options.onWaitChange?.(sessionID, delta > 0);
  };

  /** Takes a call out of its queue and lets its hook return. */
  const settle = (lease: Lease): void => {
    const at = queues[lease.pool].indexOf(lease);
    if (at >= 0) queues[lease.pool].splice(at, 1);
    clearTimeout(lease.timer);
    if (lease.waiting) {
      lease.waiting = false;
      countWait(lease.sessionID, -1);
    }
    lease.resume?.();
  };

  /** Takes a call out of its queue and fails its hook, so it never runs unadmitted. */
  const refuse = (lease: Lease, message: string): void => {
    delete lease.resume;
    settle(lease);
    lease.reject?.(new Error(message));
  };

  const release = (lease: Lease): void => {
    if (!active.delete(lease)) return;
    clearTimeout(lease.timer);
    pump(lease.pool);
    changed();
  };

  const expireIn = (lease: Lease, ms: number): void => {
    clearTimeout(lease.timer);
    lease.expiresAt = Date.now() + ms;
    lease.timer = after(ms, () => release(lease));
  };

  const grant = (lease: Lease): void => {
    settle(lease);
    active.add(lease);
    expireIn(lease, TTL_MS[lease.pool]);
    changed();
  };

  function pump(pool: ResourcePool): void {
    const limit = pool === "krita" ? 1 : pool === "heavy" ? heavyLimit : staticLimit;
    while (!disposed && limit !== undefined && queues[pool].length > 0 && activeCount(pool) < limit) {
      grant(queues[pool][0]!);
    }
  }

  const refreshLimits = (): void => {
    void Promise.resolve()
      .then(() => options.hardware.limits())
      .then(
        (limits) => {
          if (disposed) return;
          if (heavyLimit !== limits.maxHeavyConcurrentJobs || staticLimit !== limits.maxParallelStaticJobs) {
            heavyLimit = limits.maxHeavyConcurrentJobs;
            staticLimit = limits.maxParallelStaticJobs;
            changed();
          }
          pump("heavy");
          pump("static");
        },
        () => {
          if (disposed) return;
          if (heavyLimit === undefined) {
            heavyLimit = SAFE_LIMIT;
            staticLimit = SAFE_LIMIT;
            changed();
          }
          pump("heavy");
          pump("static");
        },
      );
  };

  /** Krita takes one operation at a time, so an overdue waiter is refused rather than overlapped. */
  const mustRefuse = (lease: Lease): boolean => lease.pool === "krita" && activeCount("krita") > 0;

  return {
    active,
    release,
    acquire(lease: Lease): Promise<void> {
      if (disposed) return Promise.resolve();
      if (lease.pool !== "krita") refreshLimits();
      if (queues[lease.pool].length >= MAX_QUEUED_JOBS) {
        if (lease.pool === "static") return Promise.reject(new Error(STATIC_FULL));
        if (mustRefuse(lease)) return Promise.reject(new Error(KRITA_BUSY));
        grant(lease);
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        lease.resume = resolve;
        lease.reject = reject;
        lease.timer = after(WAIT_MS[lease.pool], () => {
          if (!mustRefuse(lease)) return grant(lease);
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
    evict(matches: (lease: Lease) => boolean): void {
      const dead = queued().filter(matches);
      for (const lease of dead) refuse(lease, EVICTED);
      if (dead.length > 0) changed();
    },
    releaseWhere(matches: (lease: Lease) => boolean): void {
      for (const lease of [...active]) if (matches(lease)) release(lease);
    },
    /** Restarts the TTL of leases the host just showed to be still running. */
    renew(matches: (lease: Lease) => boolean): void {
      for (const lease of active) if (matches(lease)) expireIn(lease, TTL_MS[lease.pool]);
    },
    /** A background shell may have exited unheard, so its slot gets only a short grace. */
    onReconnect(): void {
      for (const lease of [...active]) {
        // A static lease has no shell to lose; its child session settles it.
        if (!lease.background || lease.pool === "static") continue;
        const left = Math.min((lease.expiresAt ?? 0) - Date.now(), RECONNECT_GRACE_MS);
        if (left <= 0) release(lease);
        else expireIn(lease, left);
      }
    },
    snapshot(): ResourceGateSnapshot {
      if (!disposed) refreshLimits();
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
    dispose(): void {
      disposed = true;
      for (const lease of queued()) refuse(lease, DISPOSED);
      for (const lease of active) clearTimeout(lease.timer);
      active.clear();
      clearTimeout(emitTimer);
    },
  };
}
