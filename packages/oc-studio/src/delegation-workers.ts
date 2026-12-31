import {
  MAX_FINISHED_CHILDREN,
  attachTargetOf,
  callIDOf,
  childSessionIDOf,
  createWorkerKey,
  detailOf,
  normalizeReleaseOptions,
  normalizeTrackingOptions,
  notifyWorker,
  promptPrintOf,
  pruneCalls,
  registerWorker,
  removeEntry,
  roleOf,
  safeCall,
  soleWorker,
  taskSummaryOf,
  trackerFor,
  trackers,
} from "./delegation-workers-model.js";
import type { WorkerDetailInput } from "./worker-activity.js";
import type {
  DelegationCallEventLike,
  DelegationWorkerStateLike,
  PendingWorker,
  WorkerChangeHandler,
  WorkerReleaseOptions as BaseReleaseOptions,
  WorkerTracker,
  WorkerTrackingOptions,
} from "./delegation-workers-model.js";

export { createWorkerKey };
export type {
  DelegationCallEventLike,
  DelegationWorkerStateLike,
  WorkerChangeHandler,
  WorkerTrackingOptions,
};

export interface WorkerReleaseOptions extends BaseReleaseOptions {
  /** Kept only when the worker completed. */
  resultExcerpt?: string;
}

/** How to untrack a call refused after tracking, which gets no `execute.after`. */
const rollbacks = new WeakMap<object, () => void>();

export function rollbackTrackedCall(event: object): void {
  rollbacks.get(event)?.();
  rollbacks.delete(event);
}

/** Adds something to undo if a tracked call is refused; call it after tracking. */
export function onTrackedCallRollback(event: object, undo: () => void): void {
  const prior = rollbacks.get(event);
  rollbacks.set(event, () => {
    prior?.();
    undo();
  });
}

/** Records an active delegated worker and remembers its call for `execute.after`. */
export function trackDelegatedWorker(
  effortState: object,
  event: DelegationCallEventLike,
  agent: string,
  childSessionID?: string,
  optionsOrCallback?: WorkerTrackingOptions | WorkerChangeHandler,
): string | undefined {
  const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";
  if (sessionID.length === 0) return undefined;
  const tracking = normalizeTrackingOptions(optionsOrCallback);
  const onWorkerChange = tracking.onWorkerChange ?? event.onWorkerChange;
  const callID = callIDOf(event);
  const explicitChild = typeof childSessionID === "string" && childSessionID.trim().length > 0
    ? childSessionID.trim()
    : undefined;
  const resolvedChildSessionID = explicitChild ?? childSessionIDOf(event);
  let workerKey = createWorkerKey(agent, resolvedChildSessionID, callID);
  const state = effortState as DelegationWorkerStateLike;
  const startedAt = new Date().toISOString();
  let tracked = false;
  try {
    if (typeof state.addWorker === "function") {
      state.addWorker(sessionID, workerKey);
      tracked = true;
    } else if (typeof state.trackWorker === "function") {
      state.trackWorker(sessionID, workerKey);
      tracked = true;
    }
  } catch {
    return undefined;
  }
  const hasDetailHooks =
    typeof state.upsertWorkerDetail === "function" ||
    typeof state.recordActivity === "function";
  if (!tracked && !hasDetailHooks) return workerKey;
  const tracker = trackerFor(effortState);
  if (resolvedChildSessionID) tracker.finished.delete(resolvedChildSessionID);
  const entry: PendingWorker = {
    sessionID,
    workerKey,
    agent,
    startedAt,
    ...(resolvedChildSessionID ? { childSessionID: resolvedChildSessionID } : {}),
    ...(tracking.model ? { model: tracking.model } : {}),
    ...(tracking.effort ? { effort: tracking.effort } : {}),
    ...(tracking.seatRound ? { seatRound: tracking.seatRound } : {}),
    ...(tracking.councilId ? { councilId: tracking.councilId } : {}),
  };
  const taskSummary = taskSummaryOf(event.input);
  if (taskSummary) entry.taskSummary = taskSummary;
  const promptPrint = promptPrintOf(event.input);
  if (promptPrint) entry.promptPrint = promptPrint;
  registerWorker(tracker, entry, callID);
  rollbacks.set(event, () => {
    const refused = { status: "failed", errorSummary: "Refused before launch" };
    releaseDelegatedWorker(effortState, event, { ...refused, ...(onWorkerChange ? { onWorkerChange } : {}) });
  });
  // A reused call ID got a unique key, which needs its own slot.
  if (entry.workerKey !== workerKey) {
    workerKey = entry.workerKey;
    safeCall(() => (state.addWorker ?? state.trackWorker)?.call(state, sessionID, workerKey));
  }
  safeCall(
    typeof state.upsertWorkerDetail === "function"
      ? () =>
          state.upsertWorkerDetail!(sessionID, {
            id: workerKey,
            roleId: agent,
            label: tracking.seatLabel ?? agent,
            status: "running",
            ...(tracking.seatLabel ? { seatLabel: tracking.seatLabel } : {}),
            ...(tracking.seatRound ? { seatRound: tracking.seatRound } : {}),
            ...(tracking.seatLens ? { seatLens: tracking.seatLens } : {}),
            ...(tracking.councilId ? { councilId: tracking.councilId } : {}),
            ...(resolvedChildSessionID ? { childSessionID: resolvedChildSessionID } : {}),
            startedAt,
            ...(taskSummary ? { taskSummary } : {}),
            ...(tracking.model ? { model: tracking.model } : {}),
            ...(tracking.variant ? { variant: tracking.variant } : {}),
            ...(tracking.effort ? { effort: tracking.effort } : {}),
            ...(tracking.parentId ? { parentId: tracking.parentId } : {}),
          })
      : undefined,
  );
  safeCall(
    typeof state.recordActivity === "function"
      ? () =>
          state.recordActivity!(sessionID, {
            kind: "delegation",
            label: `Delegated to ${agent}`,
            roleId: agent,
            workerId: workerKey,
            status: "running",
            timestamp: startedAt,
          })
      : undefined,
  );
  notifyWorker(sessionID, workerKey, agent, "running", onWorkerChange);
  return workerKey;
}

/** Models of this session's pending or running seats in one council round. */
export function runningSeatModels(effortState: object, sessionID: string, round: string): string[] {
  const list = trackers.get(effortState)?.bySession.get(sessionID) ?? [];
  return list.flatMap((entry) => (entry.seatRound === round && entry.model ? [entry.model] : []));
}

/** The one round shared by every running, not yet bound worker of the seat `agent`. */
export function pendingUnboundSeatRound(effortState: object, agent: string): string | undefined {
  const entries = [...(trackers.get(effortState)?.bySession.values() ?? [])].flat();
  const unbound = entries.filter((e) => e.agent === agent && !(e.childSessionID ?? detailOf(effortState, e)?.childSessionID));
  const rounds = new Set(unbound.flatMap((entry) => entry.seatRound ?? []));
  return rounds.size === 1 ? [...rounds][0] : undefined;
}

/** Running workers of one role in every session; a child tracked twice counts once. */
export function activeWorkerCount(effortState: object, agent: string): number {
  const workers = new Set<string>();
  for (const list of trackers.get(effortState)?.bySession.values() ?? []) {
    for (const entry of list) {
      if (entry.agent !== agent) continue;
      workers.add(entry.childSessionID ?? detailOf(effortState, entry)?.childSessionID ?? entry.workerKey);
    }
  }
  return workers.size;
}

/** True while any session has a delegated worker that has not been released. */
export function hasTrackedWorkers(effortState: object): boolean {
  return [...(trackers.get(effortState)?.bySession.values() ?? [])].some((list) => list.length > 0);
}

/** True while a pending call or a supervised worker detail binds this child session. */
export function isChildTracked(effortState: object, childSessionID: string): boolean {
  return delegatingSessionOf(effortState, childSessionID) !== undefined;
}

/** True when a pending call or a supervised worker detail binds this child session to `agent`. */
export function isTrackedChildOf(effortState: object, childSessionID: string, agent: string): boolean {
  const state = effortState as { getWorkerDetails?(sessionID: string): WorkerDetailInput[] };
  for (const [sessionID, list] of trackers.get(effortState)?.bySession ?? []) {
    if (list.some((entry) => entry.agent === agent && entry.childSessionID === childSessionID)) return true;
    // Foreground children are only bound on the detail, by the watchdog.
    const details = state.getWorkerDetails?.(sessionID) ?? [];
    if (details.some((detail) => detail.roleId === agent && detail.childSessionID === childSessionID)) return true;
  }
  return false;
}

/** The role a tracked child session was delegated to. */
function trackedChildRoleOf(effortState: object, childSessionID: string): string | undefined {
  const state = effortState as { getWorkerDetails?(sessionID: string): WorkerDetailInput[] };
  for (const [sessionID, list] of trackers.get(effortState)?.bySession ?? []) {
    const role =
      list.find((entry) => entry.childSessionID === childSessionID)?.agent ??
      // Foreground children are only bound on the detail, by the watchdog.
      state.getWorkerDetails?.(sessionID)?.find((detail) => detail.childSessionID === childSessionID)?.roleId;
    if (role) return role;
  }
  return undefined;
}

/** The calling role: the event's agent, else the role its tracked child session was launched as. */
export function callerRoleOf(
  event: { agent?: string; sessionID?: string },
  effortState: object,
): string | undefined {
  const agent = typeof event.agent === "string" ? event.agent.trim() : "";
  return agent || trackedChildRoleOf(effortState, event.sessionID ?? "");
}

/** The effort tier a running delegated child was launched with. */
export function delegatedEffortOf(effortState: object, childSessionID: string): string | undefined {
  const state = effortState as { getWorkerDetails?(sessionID: string): WorkerDetailInput[] };
  for (const [sessionID, list] of trackers.get(effortState)?.bySession ?? []) {
    const effort =
      list.find((entry) => entry.childSessionID === childSessionID)?.effort ??
      // Foreground children are only bound on the detail, by the watchdog.
      state.getWorkerDetails?.(sessionID)?.find((detail) => detail.childSessionID === childSessionID)?.effort;
    if (effort) return effort;
  }
  return undefined;
}

/** The session that launched a running delegated child. */
export function delegatingSessionOf(effortState: object, childSessionID: string): string | undefined {
  const state = effortState as { getWorkerDetails?(sessionID: string): WorkerDetailInput[] };
  for (const [sessionID, list] of trackers.get(effortState)?.bySession ?? []) {
    if (
      list.some((entry) => entry.childSessionID === childSessionID) ||
      state.getWorkerDetails?.(sessionID)?.some((detail) => detail.childSessionID === childSessionID)
    ) {
      return sessionID;
    }
  }
  return undefined;
}

/** Removes the tracked worker for a completed or failed delegated call. */
export function releaseDelegatedWorker(
  effortState: object,
  event: DelegationCallEventLike,
  optionsOrCallback?: WorkerReleaseOptions | WorkerChangeHandler,
): string | undefined {
  const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";
  if (sessionID.length === 0) return undefined;
  const releaseOptions = normalizeReleaseOptions(optionsOrCallback);
  const onWorkerChange = releaseOptions.onWorkerChange ?? event.onWorkerChange;
  const tracker = trackers.get(effortState);
  if (!tracker) return undefined;
  const callID = callIDOf(event);
  const childSessionID = childSessionIDOf(event);
  let trackerSessionID = sessionID;
  let sessionList = tracker.bySession.get(trackerSessionID);
  if (!sessionList) {
    for (const [candidateSessionID, list] of tracker.bySession) {
      if (list.some((item) => item.childSessionID === sessionID)) {
        trackerSessionID = candidateSessionID;
        sessionList = list;
        break;
      }
    }
  }
  const lookupChild = childSessionID ??
    (sessionID !== trackerSessionID ? sessionID : undefined);
  const role = roleOf(event);
  let entry: PendingWorker | undefined;
  if (callID) {
    const callKey = `${trackerSessionID}:${callID}`;
    const shared = tracker.ambiguous.has(callKey);
    const candidate = shared ? undefined : tracker.byCall.get(callKey) ?? (
      lookupChild
        ? [...tracker.byCall.values()].find((item) =>
          item.sessionID === trackerSessionID && item.childSessionID === lookupChild,
        )
        : undefined
    );
    if (
      candidate &&
      (!lookupChild || !candidate.childSessionID || candidate.childSessionID === lookupChild)
    ) {
      entry = candidate;
    } else if (sessionList && (shared || lookupChild)) {
      entry = soleWorker(sessionList.filter((item) => item.callKey === callKey &&
        (!role || item.agent === role) && (!lookupChild || item.childSessionID === lookupChild)), event.input);
    }
  }
  if (!entry && sessionList && (lookupChild || !callID)) {
    const matching = sessionList.filter((item) =>
      (!lookupChild || item.childSessionID === lookupChild) && (!role || item.agent === role));
    // Calls without any ID are interchangeable slots, released oldest first.
    entry = lookupChild ? soleWorker(matching, event.input) : matching[0];
  }
  if (!entry) return undefined;
  const failed = event.status === "error" || event.status === "failed";
  return releaseEntry(effortState, tracker, entry, {
    ...releaseOptions,
    status: releaseOptions.status ?? (failed ? "failed" : "completed"),
    ...(onWorkerChange ? { onWorkerChange } : {}),
  });
}

function releaseEntry(
  effortState: object,
  tracker: WorkerTracker,
  entry: PendingWorker,
  releaseOptions: WorkerReleaseOptions & { status: string },
): string {
  const sessionList = tracker.bySession.get(entry.sessionID);
  if (sessionList) {
    removeEntry(sessionList, entry);
    if (sessionList.length === 0) tracker.bySession.delete(entry.sessionID);
  }
  pruneCalls(tracker, entry.sessionID);
  const state = effortState as DelegationWorkerStateLike;
  const status = releaseOptions.status;
  const outcome = status === "failed" || status === "interrupted" ? status : "completed";
  const endedAt = releaseOptions.endedAt ?? new Date().toISOString();
  const startedMs = Date.parse(entry.startedAt);
  const endedMs = Date.parse(endedAt);
  const durationMs =
    releaseOptions.durationMs ??
    (Number.isFinite(startedMs) && Number.isFinite(endedMs)
      ? Math.max(0, Math.round(endedMs - startedMs))
      : undefined);
  const resultExcerpt = outcome === "completed" ? releaseOptions.resultExcerpt : undefined;
  // A specific class, whoever reported it first, beats the generic `task`.
  const reported = releaseOptions.failureClass;
  const failureClass =
    reported && reported !== "task"
      ? reported
      : (detailOf(effortState, entry)?.failureClass ?? reported);
  const summary =
    reported && reported !== "task" && releaseOptions.errorSummary
      ? ` — ${releaseOptions.errorSummary}`
      : "";
  safeCall(
    typeof state.removeWorker === "function"
      ? () => state.removeWorker!(entry.sessionID, entry.workerKey)
      : undefined,
  );
  safeCall(
    typeof state.removeWorkerDetail === "function"
      ? () =>
          state.removeWorkerDetail!(entry.sessionID, entry.workerKey, {
            status,
            endedAt,
            ...(durationMs !== undefined ? { durationMs } : {}),
            ...(failureClass ? { failureClass } : {}),
            ...(resultExcerpt ? { resultExcerpt } : {}),
          })
      : undefined,
  );
  safeCall(
    typeof state.recordActivity === "function"
      ? () =>
          state.recordActivity!(entry.sessionID, {
            kind: "delegation",
            label: `Delegation ${outcome}: ${entry.agent}${summary}`,
            roleId: entry.agent,
            workerId: entry.workerKey,
            status: outcome,
            ...(failureClass ? { failureClass } : {}),
            timestamp: endedAt,
          })
      : undefined,
  );
  notifyWorker(entry.sessionID, entry.workerKey, entry.agent, status, releaseOptions.onWorkerChange);
  return entry.workerKey;
}

/**
 * Binds an asynchronously launched child session to its tracked worker instead of
 * releasing it. The worker then lives until the child session itself ends.
 */
export function attachDelegatedChild(
  effortState: object,
  event: DelegationCallEventLike,
  childSessionID: string,
  onWorkerChange?: WorkerChangeHandler,
): string | undefined {
  const tracker = trackers.get(effortState);
  if (!tracker) return undefined;
  const entry = attachTargetOf(tracker, event, childSessionID);
  if (!entry) return undefined;
  entry.childSessionID = childSessionID;
  entry.background = true;
  const existing = detailOf(effortState, entry);
  const state = effortState as DelegationWorkerStateLike;
  if (existing) {
    safeCall(() => state.upsertWorkerDetail?.(entry.sessionID, { ...existing, childSessionID }));
  }
  const finished = tracker.finished.get(childSessionID);
  if (finished) {
    releaseEntry(effortState, tracker, entry, {
      status: finished,
      ...(onWorkerChange ? { onWorkerChange } : {}),
    });
  }
  return entry.workerKey;
}

/** Forgets an earlier terminal status when a (resumed) session starts executing again. */
export function noteDelegatedChildStarted(effortState: object, childSessionID: string): void {
  trackers.get(effortState)?.finished.delete(childSessionID);
}

/** Releases background workers bound to a child session that ended; returns their parent sessions. */
export function releaseBackgroundChild(
  effortState: object,
  childSessionID: string,
  status: string,
  onWorkerChange?: WorkerChangeHandler,
): string[] {
  const tracker = trackerFor(effortState);
  tracker.finished.delete(childSessionID);
  tracker.finished.set(childSessionID, status);
  if (tracker.finished.size > MAX_FINISHED_CHILDREN) {
    tracker.finished.delete(tracker.finished.keys().next().value!);
  }
  const parents = new Set<string>();
  for (const list of [...tracker.bySession.values()]) {
    for (const entry of [...list]) {
      if (!entry.background || entry.childSessionID !== childSessionID) continue;
      releaseEntry(effortState, tracker, entry, {
        status,
        ...(onWorkerChange ? { onWorkerChange } : {}),
      });
      parents.add(entry.sessionID);
    }
  }
  return [...parents];
}

/**
 * Cleans up a session whose execution ended while keeping workers whose child
 * session is still running. Returns `false` when nothing has to be kept, so the
 * caller can clear the whole session.
 */
export function releaseIdleSessionWorkers(
  effortState: object,
  sessionID: string,
  status: string,
  isChildActive: (childSessionID: string) => boolean,
): boolean {
  const state = effortState as DelegationWorkerStateLike & {
    getActiveWorkers?(sessionID: string): string[];
    getWorkerDetails?(sessionID: string): Array<{ id: string; childSessionID?: string }>;
  };
  const tracker = trackers.get(effortState);
  const list = tracker?.bySession.get(sessionID) ?? [];
  const kept = list.filter((entry) => {
    const child = entry.childSessionID ?? detailOf(effortState, entry)?.childSessionID;
    if (!entry.background && !(child && isChildActive(child))) return false;
    entry.childSessionID = child;
    entry.background = true;
    return true;
  });
  const keptKeys = new Set(kept.map((entry) => entry.workerKey));
  const details = state.getWorkerDetails?.(sessionID) ?? [];
  for (const detail of details) {
    if (detail.childSessionID && isChildActive(detail.childSessionID)) keptKeys.add(detail.id);
  }
  if (keptKeys.size === 0) return false;
  if (kept.length > 0) tracker!.bySession.set(sessionID, kept);
  else tracker?.bySession.delete(sessionID);
  if (tracker) pruneCalls(tracker, sessionID);
  for (const workerKey of state.getActiveWorkers?.(sessionID) ?? []) {
    if (!keptKeys.has(workerKey)) safeCall(() => state.removeWorker?.(sessionID, workerKey));
  }
  for (const detail of details) {
    if (!keptKeys.has(detail.id)) {
      safeCall(() => state.removeWorkerDetail?.(sessionID, detail.id, { status }));
    }
  }
  return true;
}

/** Drops all pending delegation tracker state for a cleared or deleted session. */
export function clearDelegationWorkerTracking(effortState: object, sessionID: string): void {
  if (typeof sessionID !== "string" || sessionID.trim().length === 0) return;
  const tracker = trackers.get(effortState);
  if (!tracker) return;
  tracker.bySession.delete(sessionID);
  pruneCalls(tracker, sessionID);
}
