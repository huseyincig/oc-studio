/** Types, tracker storage and pure helpers behind delegated worker tracking. */
import { createHash, randomUUID } from "node:crypto";
import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import type { ActivityEntryInput, WorkerDetail, WorkerDetailInput, WorkerDetailPatch } from "./worker-activity.js";

/** Optional callback receiving worker lifecycle changes (best-effort). */
export type WorkerChangeHandler = (event: WorkerUpdatedEvent) => unknown;

/** Optional metadata captured when a delegated worker starts. */
export interface WorkerTrackingOptions {
  onWorkerChange?: WorkerChangeHandler;
  model?: string;
  variant?: string;
  effort?: string;
  parentId?: string;
  seatLabel?: string;
  seatRound?: string;
  seatLens?: string;
  councilId?: string;
}

/** Optional release behavior overriding status or callback. */
export interface WorkerReleaseOptions {
  onWorkerChange?: WorkerChangeHandler;
  status?: string;
  endedAt?: string;
  durationMs?: number;
  failureClass?: string;
  errorSummary?: string;
}

/** Minimal effort-state surface needed for active delegated worker tracking. */
export interface DelegationWorkerStateLike {
  addWorker?(sessionID: string, workerID: string): unknown;
  trackWorker?(sessionID: string, workerID: string): unknown;
  removeWorker?(sessionID: string, workerID: string): unknown;
  upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
  removeWorkerDetail?(sessionID: string, workerID: string, patch?: WorkerDetailPatch): unknown;
  recordActivity?(sessionID: string, entry: ActivityEntryInput): unknown;
}

/** Structural view of an event that starts or ends a delegated tool call. */
export interface DelegationCallEventLike {
  sessionID: string;
  id?: string;
  callID?: string;
  childSessionID?: string;
  status?: string;
  input?: unknown;
  onWorkerChange?: WorkerChangeHandler;
}

export interface PendingWorker {
  sessionID: string;
  workerKey: string;
  callKey?: string;
  agent: string;
  childSessionID?: string;
  startedAt: string;
  /** Set when the host launched the child asynchronously; its own terminal event releases it. */
  background?: boolean;
  model?: string;
  effort?: string;
  seatRound?: string;
  councilId?: string;
  taskSummary?: string;
  promptPrint?: string;
}

export interface WorkerTracker {
  byCall: Map<string, PendingWorker>;
  /** Call keys shared by several workers, which therefore name none of them. */
  ambiguous: Set<string>;
  bySession: Map<string, PendingWorker[]>;
  /** Recently ended sessions, so a child that ends before `execute.after` is not left running. */
  finished: Map<string, string>;
}

export const MAX_FINISHED_CHILDREN = 200;

export const trackers = new WeakMap<object, WorkerTracker>();

export function trackerFor(state: object): WorkerTracker {
  let tracker = trackers.get(state);
  if (!tracker) {
    tracker = { byCall: new Map(), ambiguous: new Set(), bySession: new Map(), finished: new Map() };
    trackers.set(state, tracker);
  }
  return tracker;
}

export function callIDOf(event: DelegationCallEventLike): string | undefined {
  const candidate = event.id ?? event.callID;
  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate.trim()
    : undefined;
}

export function roleOf(event: DelegationCallEventLike): string | undefined {
  if (typeof event.input !== "object" || event.input === null || Array.isArray(event.input)) {
    return undefined;
  }
  const agent = (event.input as Record<string, unknown>).agent;
  return typeof agent === "string" && agent.trim().length > 0 ? agent.trim() : undefined;
}

export function childSessionIDOf(event: DelegationCallEventLike): string | undefined {
  const direct = typeof event.childSessionID === "string" ? event.childSessionID.trim() : "";
  if (direct.length > 0) return direct;
  if (typeof event.input !== "object" || event.input === null || Array.isArray(event.input)) {
    return undefined;
  }
  const record = event.input as Record<string, unknown>;
  const fromChild = typeof record.childSessionID === "string" ? record.childSessionID.trim() : "";
  if (fromChild.length > 0) return fromChild;
  const fromInput = typeof record.sessionID === "string" ? record.sessionID.trim() : "";
  return fromInput.length > 0 ? fromInput : undefined;
}

export function safeCall(action: (() => unknown) | undefined): void {
  if (!action) return;
  try {
    const result = action();
    if (result && typeof (result as Promise<unknown>).then === "function") {
      void (result as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    // Worker tracking is observability only; it must never fail the call.
  }
}

export function normalizeTrackingOptions(
  value: WorkerTrackingOptions | WorkerChangeHandler | undefined,
): WorkerTrackingOptions {
  if (typeof value === "function") return { onWorkerChange: value };
  return value && typeof value === "object" ? value : {};
}

export function normalizeReleaseOptions(
  value: WorkerReleaseOptions | WorkerChangeHandler | undefined,
): WorkerReleaseOptions {
  if (typeof value === "function") return { onWorkerChange: value };
  return value && typeof value === "object" ? value : {};
}

export function notifyWorker(
  sessionID: string,
  workerId: string,
  roleId: string,
  status: string,
  callback: WorkerChangeHandler | undefined,
): void {
  if (typeof callback !== "function") return;
  safeCall(() => callback({ sessionID, workerId, roleId, status }));
}

export function taskSummaryOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  for (const key of ["description", "task", "prompt"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim().slice(0, 200);
    }
  }
  return undefined;
}

/** Compact identity of a call's prompt, without the warning the runtime appends after tracking. */
export function promptPrintOf(input: unknown): string | undefined {
  const prompt = (input as { prompt?: unknown } | null | undefined)?.prompt;
  if (typeof prompt !== "string") return undefined;
  const own = prompt.split("\n\n[oc-studio] Warning:")[0]!.trim();
  return own ? createHash("sha1").update(own).digest("base64url") : undefined;
}

/** Builds a unique worker key so parallel same-role workers never collapse. */
export function createWorkerKey(agent: string, childSessionID?: string, callID?: string): string {
  const child = typeof childSessionID === "string" ? childSessionID.trim() : "";
  const call = typeof callID === "string" ? callID.trim() : "";
  const unique = [child, call].filter((part) => part.length > 0).join(":") || randomUUID();
  return `${agent}:${unique}`;
}

const SHADOW_END_SKEW_MS = 2_000;
/** What only the watchdog observes, so a provisional row may be its sole holder. */
const SHADOW_TELEMETRY = [
  "model", "variant", "reasoningChars", "outputChars", "toolCount", "lastTool", "loadedSkills",
  "inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens", "costUsd", "ttftMs", "tps",
] as const;
const SHADOW_SIGNALS = ["failureClass", "health", "stallReason"] as const;

/** An interruption or failure only the shadow saw outranks the call row's generic `completed`. */
function foldSignals(row: Record<string, unknown>, shadow: WorkerDetail): void {
  if (shadow.status !== "interrupted" && shadow.status !== "failed") return;
  const outranks = row.status === "completed";
  if (outranks) {
    row.status = shadow.status;
    delete row.resultExcerpt;
  }
  for (const key of SHADOW_SIGNALS) if (shadow[key] && (outranks || !row[key])) row[key] = shadow[key];
}

/** True when both rows cover one run; a later turn of a reused child does not. */
function sameRun(a: WorkerDetail, b: WorkerDetail): boolean {
  const span = (row: WorkerDetail): [number, number] => {
    const start = Date.parse(row.startedAt ?? "");
    const open = row.status === "running" || row.status === "stalled";
    const end = Date.parse(row.endedAt ?? "");
    return [start, Number.isFinite(end) ? end : open ? Infinity : start + (row.durationMs ?? 0)];
  };
  const [aStart, aEnd] = span(a);
  const [bStart, bEnd] = span(b);
  return (aStart <= bEnd && bStart <= aEnd) || Math.abs(aEnd - bEnd) <= SHADOW_END_SKEW_MS;
}

/**
 * Folds the watchdog's provisional `role:child` rows into the tracked call row
 * of the same run, so one delegation is never counted twice.
 */
export function collapseShadowRows(rows: WorkerDetail[]): WorkerDetail[] {
  const isShadow = (row: WorkerDetail): boolean =>
    !!row.childSessionID && !row.taskSummary && !row.councilId &&
    (row.id === `${row.roleId}:${row.childSessionID}` || row.id === `subagent:${row.childSessionID}`);
  const result = [...rows];
  for (const shadow of rows.filter(isShadow)) {
    const index = result.findIndex((row) =>
      !isShadow(row) && row.childSessionID === shadow.childSessionID &&
      (row.roleId === shadow.roleId || shadow.roleId === "subagent") && sameRun(row, shadow));
    if (index < 0) continue;
    const filled: Record<string, unknown> = { ...result[index]! };
    for (const key of SHADOW_TELEMETRY) filled[key] ??= shadow[key];
    for (const key of SHADOW_TELEMETRY) if (filled[key] === undefined) delete filled[key];
    foldSignals(filled, shadow);
    result[index] = filled as unknown as WorkerDetail;
    result.splice(result.indexOf(shadow), 1);
  }
  return result;
}

/** Records a new worker's call. A reused call ID never replaces the earlier entry. */
export function registerWorker(tracker: WorkerTracker, entry: PendingWorker, callID: string | undefined): void {
  const list = tracker.bySession.get(entry.sessionID) ?? [];
  const base = entry.workerKey;
  for (let n = 2; list.some((item) => item.workerKey === entry.workerKey); n += 1) entry.workerKey = `${base}#${n}`;
  if (callID) {
    const callKey = `${entry.sessionID}:${callID}`;
    entry.callKey = callKey;
    if (tracker.byCall.has(callKey) || list.some((item) => item.callKey === callKey)) tracker.ambiguous.add(callKey);
    else tracker.byCall.set(callKey, entry);
  }
  list.push(entry);
  tracker.bySession.set(entry.sessionID, list);
}

/** Forgets the call keys of one session that no remaining worker uses. */
export function pruneCalls(tracker: WorkerTracker, sessionID: string): void {
  const list = tracker.bySession.get(sessionID) ?? [];
  for (const [key, entry] of tracker.byCall) {
    if (entry.sessionID === sessionID && !list.includes(entry)) tracker.byCall.delete(key);
  }
  for (const key of tracker.ambiguous) {
    if (key.startsWith(`${sessionID}:`) && !list.some((item) => item.callKey === key)) tracker.ambiguous.delete(key);
  }
}

/** The one candidate, told apart by its task if need be; never a guess by list order. */
export function soleWorker(candidates: PendingWorker[], input: unknown): PendingWorker | undefined {
  if (candidates.length <= 1) return candidates[0];
  const summary = taskSummaryOf(input);
  const same = summary ? candidates.filter((item) => item.taskSummary === summary) : [];
  if (same.length === 1) return same[0];
  const print = promptPrintOf(input);
  const exact = print ? (same.length ? same : candidates).filter((item) => item.promptPrint === print) : [];
  return exact.length === 1 ? exact[0] : undefined;
}

/** The worker a background launch belongs to; one bound to another child is never taken over. */
export function attachTargetOf(
  tracker: WorkerTracker,
  event: DelegationCallEventLike,
  childSessionID: string,
): PendingWorker | undefined {
  const callID = callIDOf(event);
  const callKey = callID ? `${event.sessionID}:${callID}` : undefined;
  const free = (item: PendingWorker): boolean => !item.childSessionID || item.childSessionID === childSessionID;
  if (callKey && !tracker.ambiguous.has(callKey)) {
    const exact = tracker.byCall.get(callKey);
    return exact && free(exact) ? exact : undefined;
  }
  const role = roleOf(event);
  const candidates = (tracker.bySession.get(event.sessionID) ?? []).filter((item) =>
    (callKey ? item.callKey === callKey : !item.background) && (!role || item.agent === role) && free(item));
  const bound = candidates.filter((item) => item.childSessionID === childSessionID);
  return soleWorker(bound.length ? bound : candidates, event.input);
}

/**
 * Binds the child the host named for one delegation call. An entry already bound
 * to another child is left alone, as Code Mode children share one call ID.
 */
export function bindChildToCall(
  effortState: object,
  parentSessionID: string,
  callID: string,
  childSessionID: string,
): boolean {
  const tracker = trackers.get(effortState);
  const callKey = `${parentSessionID}:${callID}`;
  if (tracker?.ambiguous.has(callKey)) return false;
  const entry = tracker?.byCall.get(callKey);
  if (!entry || (entry.childSessionID && entry.childSessionID !== childSessionID)) return false;
  entry.childSessionID = childSessionID;
  const detail = detailOf(effortState, entry);
  const state = effortState as DelegationWorkerStateLike;
  if (detail && detail.childSessionID !== childSessionID) {
    safeCall(() => state.upsertWorkerDetail?.(parentSessionID, { ...detail, childSessionID }));
  }
  return true;
}

/** Tracks a background child found still running after a reload, so its terminal event releases it. */
export function adoptBackgroundWorker(
  effortState: object,
  sessionID: string,
  worker: { workerKey: string; agent: string; childSessionID: string; startedAt: string; councilId?: string },
): void {
  const list = trackerFor(effortState).bySession.get(sessionID) ?? [];
  if (list.some((entry) => entry.childSessionID === worker.childSessionID)) return;
  list.push({ ...worker, sessionID, background: true });
  trackerFor(effortState).bySession.set(sessionID, list);
  const state = effortState as DelegationWorkerStateLike;
  const { workerKey, agent, childSessionID, startedAt, councilId } = worker;
  safeCall(() => state.addWorker?.(sessionID, workerKey));
  safeCall(() =>
    state.upsertWorkerDetail?.(sessionID, {
      id: workerKey, roleId: agent, label: agent, status: "running", childSessionID, startedAt,
      ...(councilId ? { councilId } : {}),
    }),
  );
}

export function removeEntry(list: PendingWorker[], entry: PendingWorker): void {
  const index = list.indexOf(entry);
  if (index >= 0) list.splice(index, 1);
}

export function detailOf(effortState: object, entry: PendingWorker): WorkerDetailInput | undefined {
  const state = effortState as { getWorkerDetails?(sessionID: string): WorkerDetailInput[] };
  return state.getWorkerDetails?.(entry.sessionID).find((detail) => detail.id === entry.workerKey);
}
