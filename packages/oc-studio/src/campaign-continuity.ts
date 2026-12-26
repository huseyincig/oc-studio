/** One bounded campaign ledger per root session, persisted best-effort in host storage. */
import {
  CampaignEntryChannel, emptyRecord, interrupt, MAX_ACTIVE, MAX_STAMPS, MAX_VERIFIED,
  applyFallback, parseDeliverable, parseFailure, parseFallback, parseRecord, parseWorker, probeOutcome, text,
  detailLists, settleWorker,
} from "./campaign-continuity-entry.js";
import type {
  CampaignContinuityRecord, CampaignDetailLists, CampaignEntryLike, CampaignWorker, DirectorFailure,
  FallbackState, ProbeOutcome, SessionProbe,
} from "./campaign-continuity-entry.js";
import type { StorageLike } from "./effort-state.js";

export { verifyBackgroundClaimReceipt } from "./campaign-continuity-entry.js";
export type {
  CampaignContinuityRecord, CampaignWorker, DirectorFailure, FallbackState, InterruptedWorker,
  SessionProbe, VerifiedDeliverable,
} from "./campaign-continuity-entry.js";

export interface CampaignSnapshot extends CampaignDetailLists {
  activeProject?: string;
  verifiedCount: number;
  interruptedCount: number;
  directorFailure?: DirectorFailure;
  fallbackState?: FallbackState;
  reconciledAt?: string;
}

export interface ReconcileHandlers {
  onReadoptedWorker?(worker: CampaignWorker, rootSessionID: string): unknown;
  onSettledWorker?(worker: CampaignWorker, outcome: "completed" | "interrupted", rootSessionID: string): unknown;
}

export interface ReconcileResult {
  rootSessionID: string;
  readopted: string[];
  completed: string[];
  interrupted: string[];
  unknown: string[];
}

export interface CampaignContinuityOptions {
  storage?: StorageLike;
  entry?: () => CampaignEntryLike | undefined;
  now?: () => number;
  probeTimeoutMs?: number;
  /** Backoff before each re-probe of a worker with an unknown status. */
  retryDelaysMs?: readonly number[];
}

/** A follow-up pass over the workers whose status was unknown. */
interface Retry { attempt: number; only: ReadonlySet<string> }

type Change = (record: CampaignContinuityRecord) => void;

interface RootState {
  record: CampaignContinuityRecord;
  loaded: boolean;
  /** Changes made before storage could be read, replayed onto the stored record. */
  unsaved: Change[];
  hydration?: Promise<void>;
  queued: boolean;
  written?: string;
  tail: Promise<void>;
  reconciledAt?: string;
  reconciling?: Promise<ReconcileResult>;
}

const INDEX_KEY = "oc-studio:continuity-index:v1";
const MAX_INDEXED_ROOTS = 32;
const MAX_CACHED_ROOTS = 64;
const MAX_FORGOTTEN = 200;
const MAX_UNSAVED = 64;
const PROBE_CONCURRENCY = 4;
const PROBE_TIMEOUT_MS = 5_000;
const RETRY_DELAYS_MS = [2_000, 8_000] as const;
const COMPLETED_REASON = "completed while disconnected; inspect its output before relaunching";
const UNKNOWN_REASON = "status unknown; check before relaunching";

export function continuityStorageKey(rootSessionID: string): string {
  return `oc-studio:continuity:v1:${rootSessionID}`;
}

const emptyResult = (rootSessionID: string): ReconcileResult =>
  ({ rootSessionID, readopted: [], completed: [], interrupted: [], unknown: [] });

function setOrDelete<K extends "activeProject" | "councilId" | "directorFailure" | "fallbackState">(
  record: CampaignContinuityRecord, key: K, value: CampaignContinuityRecord[K] | undefined,
): void {
  if (value === undefined) delete record[key];
  else record[key] = value;
}

async function notify(callback: () => unknown): Promise<void> {
  try {
    await callback();
  } catch {
    // A consumer failure must not stop reconciliation.
  }
}

export class CampaignContinuity {
  private readonly storage: StorageLike | undefined;
  private readonly entries: CampaignEntryChannel;
  private readonly now: () => number;
  private readonly probeTimeoutMs: number;
  private readonly retryDelaysMs: readonly number[];
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly roots = new Map<string, RootState>();
  private readonly forgotten = new Set<string>();
  private readonly pending = new Set<Promise<unknown>>();
  private index: string[] | undefined;
  private indexTail: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(options: CampaignContinuityOptions = {}) {
    this.storage = options.storage;
    this.entries = new CampaignEntryChannel(options.entry ?? (() => undefined));
    this.now = options.now ?? Date.now;
    this.probeTimeoutMs = options.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
    this.retryDelaysMs = options.retryDelaysMs ?? RETRY_DELAYS_MS;
  }

  setActiveProject(root: string, project: string | undefined): Promise<void> {
    return this.change(root, (record) => setOrDelete(record, "activeProject", text(project, 260)));
  }

  setCouncil(root: string, councilId: string | undefined): Promise<void> {
    return this.change(root, (record) => setOrDelete(record, "councilId", text(councilId)));
  }

  workerStarted(root: string, worker: Omit<CampaignWorker, "startedAt"> & { startedAt?: string }): Promise<void> {
    const at = this.timestamp();
    return this.change(root, (record) => {
      const known = record.activeWorkers.find((item) => item.childSessionID === worker.childSessionID);
      const next = parseWorker({ ...known, ...worker }, at);
      if (!next) return;
      const others = (item: { childSessionID: string }): boolean => item.childSessionID !== next.childSessionID;
      record.interruptedWorkers = record.interruptedWorkers.filter(others);
      record.completedWorkers = record.completedWorkers.filter(others);
      record.activeWorkers = known
        ? record.activeWorkers.map((item) => (item === known ? next : item))
        : [...record.activeWorkers, next].slice(-MAX_ACTIVE);
    });
  }

  workerSettled(root: string, childSessionID: string): Promise<void> {
    return this.change(root, (record) => settleWorker(record, childSessionID, UNKNOWN_REASON));
  }

  workerInterrupted(root: string, childSessionID: string, reason: string, producedFiles: string[] = []): Promise<void> {
    const at = this.timestamp();
    return this.change(root, (record) => {
      const worker = record.activeWorkers.find((item) => item.childSessionID === childSessionID);
      if (worker) interrupt(record, worker, reason, producedFiles, at);
    });
  }

  addVerifiedDeliverables(
    root: string, items: Array<{ path: string; agent: string; sizeBytes?: number }>,
  ): Promise<void> {
    const at = this.timestamp();
    return this.change(root, (record) => {
      for (const item of items) {
        const next = parseDeliverable({ ...item }, at);
        if (!next) continue;
        const known = record.verifiedDeliverables.find((entry) => entry.path === next.path);
        if (known && known.agent === next.agent && known.sizeBytes === next.sizeBytes) continue;
        record.verifiedDeliverables = [
          ...record.verifiedDeliverables.filter((entry) => entry.path !== next.path), next,
        ].slice(-MAX_VERIFIED);
      }
    });
  }

  /** Records a terminal Director failure; running children are deliberately left alone. */
  recordDirectorFailure(root: string, failure: { failureClass: string; summary: string }): Promise<void> {
    const at = this.timestamp();
    return this.change(root, (record) => {
      const next = parseFailure({ ...failure, at, activeWorkerCount: record.activeWorkers.length });
      const known = record.directorFailure;
      const same = known && next && known.failureClass === next.failureClass && known.summary === next.summary &&
        known.activeWorkerCount === next.activeWorkerCount;
      if (next && !same) record.directorFailure = next;
    });
  }

  /** `turnStartedAt` marks a successful turn, which supersedes the interruptions recorded before it. */
  clearDirectorFailure(root: string, turnStartedAt?: number): Promise<void> {
    return this.change(root, (record) => {
      delete record.directorFailure;
      if (turnStartedAt === undefined) return;
      const since = new Date(turnStartedAt).toISOString();
      record.interruptedWorkers = record.interruptedWorkers.filter((item) => item.recordedAt >= since);
    });
  }

  setFallbackState(root: string, state: FallbackState | undefined): Promise<void> {
    return this.change(root, (record) => applyFallback(record, parseFallback(state)));
  }

  /** Keeps watchdog retry budgets across reloads; `undefined` clears one. */
  setInterruptStamp(root: string, key: string, stamp: number | undefined): Promise<void> {
    return this.change(root, (record) => {
      if (record.interruptStamps[key] === stamp) return;
      delete record.interruptStamps[key];
      if (stamp !== undefined) record.interruptStamps[key] = stamp;
      for (const old of Object.keys(record.interruptStamps).slice(0, -MAX_STAMPS)) {
        delete record.interruptStamps[old];
      }
    });
  }

  async getRecord(root: string): Promise<CampaignContinuityRecord | undefined> {
    const record = (await this.load(root))?.record;
    return record?.updatedAt ? structuredClone(record) : undefined;
  }

  /** Read-only view for the GUI. */
  async getSnapshot(root: string): Promise<CampaignSnapshot | undefined> {
    const state = await this.load(root);
    if (!state?.record.updatedAt) return undefined;
    const { activeProject, verifiedDeliverables, interruptedWorkers, directorFailure, fallbackState } = state.record;
    // Ownership fields are internal; the RPC schema only knows the display ones.
    const { sessionID: _session, agent: _agent, switchedAt: _at, ...shown } = fallbackState ?? { active: false };
    return {
      ...(activeProject ? { activeProject } : {}),
      verifiedCount: verifiedDeliverables.length,
      interruptedCount: interruptedWorkers.length,
      ...detailLists(state.record),
      ...(directorFailure ? { directorFailure: { ...directorFailure } } : {}),
      ...(fallbackState ? { fallbackState: shown } : {}),
      ...(state.reconciledAt ? { reconciledAt: state.reconciledAt } : {}),
    };
  }

  /** Startup and stream-reconnect pass over one root; concurrent calls share it. */
  reconcileRoot(root: string, getSession: SessionProbe, handlers: ReconcileHandlers = {}): Promise<ReconcileResult> {
    this.cancelRetry(root);
    return this.pass(root, getSession, handlers);
  }

  private pass(
    root: string, getSession: SessionProbe, handlers: ReconcileHandlers, retry?: Retry,
  ): Promise<ReconcileResult> {
    const state = this.stateOf(root);
    if (!state) return Promise.resolve(emptyResult(root));
    state.reconciling ??= this.track(this.reconcile(root, state, getSession, handlers, retry).finally(() => {
      state.reconciling = undefined;
    }));
    return state.reconciling;
  }

  async reconcileActiveWorkers(getSession: SessionProbe, handlers: ReconcileHandlers = {}): Promise<ReconcileResult[]> {
    const results: ReconcileResult[] = [];
    for (const root of await this.activeRoots()) results.push(await this.reconcileRoot(root, getSession, handlers));
    return results;
  }

  async activeRoots(): Promise<string[]> {
    await this.queueIndex(async () => {});
    return [...(this.index ?? [])];
  }

  /** The root session was deleted: drop its stored record and its instructions entry. */
  async forgetSession(root: string): Promise<void> {
    if (!root) return;
    this.forgotten.add(root);
    this.cancelRetry(root);
    if (this.forgotten.size > MAX_FORGOTTEN) this.forgotten.delete(this.forgotten.values().next().value!);
    const state = this.roots.get(root);
    this.roots.delete(root);
    await state?.tail;
    await this.queueIndex(async () => {
      if (!this.index?.includes(root)) return;
      this.index = this.index.filter((id) => id !== root);
      await this.storage?.set(INDEX_KEY, [...this.index]);
    });
    await this.storage?.remove(continuityStorageKey(root)).catch(() => {});
    await this.entries.remove(root);
  }

  async flush(): Promise<void> {
    await Promise.allSettled([...this.pending]);
    await Promise.all([...this.roots.values()].map((state) => state.tail));
    await this.indexTail;
    await this.entries.flush();
  }

  /** Entries are kept by default, so a reloaded plugin finds the host notes still in place. */
  async dispose(options: { preserveEntries?: boolean } = {}): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const root of [...this.retryTimers.keys()]) this.cancelRetry(root);
    await this.flush();
    if (options.preserveEntries === false) await this.entries.removeInstalled();
  }

  private cancelRetry(root: string): void {
    clearTimeout(this.retryTimers.get(root));
    this.retryTimers.delete(root);
  }

  private scheduleRetry(root: string, getSession: SessionProbe, handlers: ReconcileHandlers, retry: Retry): void {
    if (this.disposed) return;
    this.cancelRetry(root);
    const timer = setTimeout(() => {
      this.retryTimers.delete(root);
      void this.pass(root, getSession, handlers, retry).catch(() => {});
    }, this.retryDelaysMs[retry.attempt - 1]);
    timer.unref?.();
    this.retryTimers.set(root, timer);
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString();
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    this.pending.add(promise);
    const done = (): void => { this.pending.delete(promise); };
    void promise.then(done, done);
    return promise;
  }

  private stateOf(root: string): RootState | undefined {
    if (!root || this.disposed || this.forgotten.has(root)) return undefined;
    let state = this.roots.get(root);
    if (!state) {
      state = { record: emptyRecord(root), loaded: false, unsaved: [], queued: false, tail: Promise.resolve() };
      this.roots.set(root, state);
      this.evictCached();
    }
    return state;
  }

  private evictCached(): void {
    if (this.roots.size <= MAX_CACHED_ROOTS) return;
    for (const [root, state] of this.roots) {
      if (state.loaded && !state.queued && !state.reconciling) {
        this.roots.delete(root);
        return;
      }
    }
  }

  private async load(root: string): Promise<RootState | undefined> {
    const state = this.stateOf(root);
    if (!state) return undefined;
    await this.hydrate(root, state);
    return this.roots.get(root) === state ? state : undefined;
  }

  /** Reads the stored record once; a failed read is retried by the next call. */
  private hydrate(root: string, state: RootState): Promise<void> {
    if (state.loaded) return Promise.resolve();
    const read = (): Promise<unknown> =>
      this.storage ? this.storage.get(continuityStorageKey(root)) : Promise.resolve(undefined);
    state.hydration ??= read().then((value) => {
      if (this.roots.get(root) !== state) return;
      state.record = parseRecord(root, value);
      this.entries.adopt(root, state.record);
      state.loaded = true;
      const replayed = state.unsaved.splice(0).filter((change) => this.apply(state, change));
      if (replayed.length > 0) this.commit(root, state);
    }, () => {
      state.hydration = undefined;
    });
    return state.hydration;
  }

  private apply(state: RootState, change: Change): boolean {
    const fingerprint = (): string => JSON.stringify({ ...state.record, updatedAt: "" });
    const before = fingerprint();
    change(state.record);
    if (fingerprint() === before) return false;
    state.record.updatedAt = this.timestamp();
    return true;
  }

  private change(root: string, change: Change): Promise<void> {
    const state = this.stateOf(root);
    if (!state) return Promise.resolve();
    return this.track(this.hydrate(root, state).then(() => {
      if (this.roots.get(root) !== state || !this.apply(state, change)) return;
      if (state.loaded) this.commit(root, state);
      else if (state.unsaved.length < MAX_UNSAVED) state.unsaved.push(change);
    }));
  }

  private commit(root: string, state: RootState): void {
    this.entries.sync(root, state.record);
    if (!this.storage || state.queued) return;
    state.queued = true;
    state.tail = state.tail
      .then(async () => {
        state.queued = false;
        if (this.roots.get(root) !== state) return;
        const serialized = JSON.stringify(state.record);
        if (serialized === state.written) return;
        await this.storage!.set(continuityStorageKey(root), JSON.parse(serialized));
        state.written = serialized;
        await this.touchIndex(root);
      })
      .catch(() => {
        // Persistence is best-effort; the next change writes again.
        state.queued = false;
      });
  }

  /** Index operations run in order; nothing is written until the stored index was read. */
  private queueIndex(operation: () => Promise<void>): Promise<void> {
    this.indexTail = this.indexTail
      .then(async () => {
        if (!this.index) {
          const stored = await this.storage?.get(INDEX_KEY);
          this.index = (Array.isArray(stored) ? stored : [])
            .filter((id): id is string => typeof id === "string").slice(-MAX_INDEXED_ROOTS);
        }
        await operation();
      })
      .catch(() => {});
    return this.indexTail;
  }

  private touchIndex(root: string): Promise<void> {
    return this.queueIndex(async () => {
      if (this.index!.at(-1) === root) return;
      const next = [...this.index!.filter((id) => id !== root), root];
      const evicted = next.splice(0, Math.max(0, next.length - MAX_INDEXED_ROOTS));
      this.index = next;
      await this.storage!.set(INDEX_KEY, [...next]);
      for (const old of evicted) {
        this.roots.delete(old);
        await this.storage!.remove(continuityStorageKey(old));
        await this.entries.remove(old);
      }
    });
  }

  private async reconcile(
    root: string, state: RootState, getSession: SessionProbe, handlers: ReconcileHandlers, retry?: Retry,
  ): Promise<ReconcileResult> {
    const result = emptyResult(root);
    await this.hydrate(root, state);
    if (this.roots.get(root) !== state || !state.loaded) return result;
    const workers = state.record.activeWorkers
      .filter((worker) => !retry || retry.only.has(worker.childSessionID))
      .map((worker) => ({ ...worker }));
    const attempt = retry?.attempt ?? 0;
    const unresolved = new Set<string>();
    let changed = false;
    const outcomes: ProbeOutcome[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, workers.length) }, async () => {
      while (next < workers.length) {
        const at = next++;
        outcomes[at] = await probeOutcome(getSession, workers[at]!.childSessionID, this.probeTimeoutMs);
      }
    }));
    if (this.roots.get(root) !== state) return result;

    const notices: Array<() => unknown> = [];
    const at = this.timestamp();
    for (const [position, worker] of workers.entries()) {
      const outcome = outcomes[position]!;
      // The worker may have settled or restarted while it was probed.
      const same = (item: CampaignWorker): boolean =>
        item.childSessionID === worker.childSessionID && item.startedAt === worker.startedAt;
      if (!state.record.activeWorkers.some(same)) continue;
      if (outcome === "unknown") {
        result.unknown.push(worker.childSessionID);
        if (attempt < this.retryDelaysMs.length) unresolved.add(worker.childSessionID);
        else changed = this.apply(state, (record) => interrupt(record, worker, UNKNOWN_REASON, [], at)) || changed;
        continue;
      }
      if (outcome === "running") {
        result.readopted.push(worker.childSessionID);
        notices.push(() => handlers.onReadoptedWorker?.(worker, root));
        continue;
      }
      changed = this.apply(state, (record) => {
        if (outcome === "interrupted") interrupt(record, worker, "session not found or stopped after restart", [], at);
        else interrupt(record, worker, COMPLETED_REASON, [], at, "completedWorkers");
      }) || changed;
      result[outcome].push(worker.childSessionID);
      notices.push(() => handlers.onSettledWorker?.(worker, outcome, root));
    }
    state.reconciledAt = at;
    // Also repairs an entry that lagged behind storage when the previous instance stopped.
    if (changed) this.commit(root, state);
    else this.entries.sync(root, state.record);
    if (unresolved.size) this.scheduleRetry(root, getSession, handlers, { attempt: attempt + 1, only: unresolved });
    for (const notice of notices) await notify(notice);
    return result;
  }
}
