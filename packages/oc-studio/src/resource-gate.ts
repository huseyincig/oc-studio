/**
 * Admission control for heavy shell jobs, static art jobs and the single Krita
 * bridge. Heavy and static work is only ever delayed; a Krita call is refused,
 * retryably, rather than run on top of another one.
 */
import { isAutomationSessionID } from "./automation-session.js";
import { forgetSeatSession } from "./creative-lab-seat.js";
import type { AfterExecuteEventLike, AfterExecuteHook, BeforeExecuteEventLike, BeforeExecuteHook } from "./delegation-types.js";
import { rollbackTrackedCall } from "./delegation-workers.js";
import {
  classifyToolCall, runningChild, runningShell, runningSuccess, shellCommandOf,
} from "./resource-gate-classify.js";
import { createResourceSlots } from "./resource-gate-slots.js";
import type { Lease, ResourceSlotOptions } from "./resource-gate-slots.js";
import type { ResourceGateSnapshot } from "./rpc-resource-gate.js";

export { MAX_QUEUED_JOBS } from "./resource-gate-slots.js";

const MAX_ENDED_SHELLS = 256;

export interface ResourceGateOptions extends ResourceSlotOptions {
  signal?: AbortSignal;
}

export interface ResourceGate {
  wrapBefore(baseHook: BeforeExecuteHook): BeforeExecuteHook;
  wrapAfter(baseHook: AfterExecuteHook): AfterExecuteHook;
  handleEvent(event: unknown): void;
  /** Releases the idle session's background leases whose shell is gone; returns how many. */
  reconcileIdle(sessionID: string, background: ReadonlyArray<{ kind?: string; shellID?: string }>): number;
  onReconnect(): void;
  /** For a background child whose end or progress was learned outside the event stream. */
  releaseStaticChild(childSessionID: string): void;
  renewStaticChild(childSessionID: string): void;
  snapshot(): ResourceGateSnapshot;
  dispose(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const callIDOf = (event: { id?: string; callID?: string }): string => text(event.id ?? event.callID);

/** What tells parallel calls of one pool apart when they share a call ID. */
function workOf(input: unknown): string | undefined {
  return shellCommandOf(input) ?? (isRecord(input) ? text(input.prompt) || undefined : undefined);
}

export function createResourceGate(options: ResourceGateOptions): ResourceGate {
  const slots = createResourceSlots(options);
  const { active, evict, release, releaseWhere, renew } = slots;
  /** Recently ended shells and child sessions; the value records whether a shell's lease was released. */
  const ended = new Map<string, boolean>();
  let disposed = false;

  const rememberEnded = (id: string, released: boolean): void => {
    ended.delete(id);
    ended.set(id, released);
    if (ended.size > MAX_ENDED_SHELLS) ended.delete(ended.keys().next().value!);
  };

  const shellEnded = (shellID: string): void => {
    if (!shellID) return;
    rememberEnded(shellID, ended.get(shellID) === true || [...active].some((lease) => lease.shellID === shellID));
    releaseWhere((lease) => lease.shellID === shellID);
  };

  const handleJob = (info: unknown): void => {
    if (!isRecord(info) || info.kind !== "shell" || isAutomationSessionID(info.sessionID)) return;
    const sessionID = text(info.sessionID);
    const shellID = text(info.shellID);
    const unbound = [...active].find(
      (lease) =>
        lease.pool === "heavy" && !lease.shellID && lease.sessionID === sessionID && lease.command === info.command,
    );
    const bound = [...active].some((lease) => lease.shellID === shellID);
    if (info.status === "running") {
      if (!shellID) return;
      if (!bound && unbound) {
        unbound.shellID = shellID;
        if (ended.has(shellID)) release(unbound);
      }
      renew((lease) => lease.shellID === shellID);
    } else {
      if (!bound && unbound?.background) release(unbound);
      shellEnded(shellID);
    }
  };

  const releaseStaticChild = (childSessionID: string, before = Number.POSITIVE_INFINITY): void => {
    if (!childSessionID) return;
    rememberEnded(childSessionID, false);
    releaseWhere((lease) => lease.childSessionID === childSessionID && lease.requestedAt <= before);
  };

  /** A success event can beat `execute.after` while the call's work keeps running. */
  const keepRunning = (data: Record<string, unknown>, matches: (lease: Lease) => boolean): void => {
    const running = runningSuccess(data);
    if (!running) return;
    for (const lease of [...active].filter((item) => matches(item) && !item.codemode && !item.background)) {
      lease.background = true;
      if (lease.pool === "static") {
        // The child may only be reported by `execute.after`.
        if (running.childSessionID) lease.childSessionID ??= running.childSessionID;
        if (lease.childSessionID && ended.has(lease.childSessionID)) release(lease);
      } else {
        lease.shellID ??= running.shellID;
        if (lease.shellID && ended.has(lease.shellID)) release(lease);
      }
    }
  };

  const handleEvent = (event: unknown): void => {
    if (disposed || !isRecord(event) || !isRecord(event.data)) return;
    const { type, data } = event;
    if (isAutomationSessionID(data.sessionID)) return;
    const sessionID = text(data.sessionID);
    const at = typeof event.created === "number" ? event.created : Number.POSITIVE_INFINITY;
    const own = (lease: Lease): boolean => lease.sessionID === sessionID && lease.requestedAt <= at;
    // A static lease that never learned its child has nothing but the parent's turn to end it.
    const endsWithExecution = (lease: Lease): boolean =>
      own(lease) && (!lease.background || (lease.pool === "static" && !lease.childSessionID));
    const childEnded = (): void => releaseStaticChild(sessionID, at);
    switch (type) {
      case "session.tool.progress": {
        const callID = text(data.id ?? data.callID);
        if (sessionID) renew((lease) => (own(lease) && lease.callID === callID) || lease.childSessionID === sessionID);
        return;
      }
      case "session.execution.started":
        ended.delete(sessionID);
        return;
      case "session.tool.success":
      case "session.tool.failed": {
        const callID = text(data.id ?? data.callID);
        if (!sessionID || !callID) return;
        const call = (lease: Lease): boolean => own(lease) && lease.callID === callID;
        evict(call);
        if (type === "session.tool.success") keepRunning(data, call);
        releaseWhere((lease) => call(lease) && !lease.codemode && !lease.background);
        return;
      }
      case "session.execution.succeeded":
        // Code Mode calls cannot outlive a finished execution either.
        releaseWhere(endsWithExecution);
        childEnded();
        return;
      case "session.execution.failed":
      case "session.execution.interrupted":
        evict(own);
        releaseWhere(endsWithExecution);
        childEnded();
        return;
      case "session.deleted":
        evict((lease) => lease.sessionID === sessionID);
        releaseWhere((lease) => lease.sessionID === sessionID);
        childEnded();
        forgetSeatSession(sessionID);
        return;
      case "experimental.job.updated":
        handleJob(data.info);
        return;
      case "shell.exited":
      case "shell.deleted":
        shellEnded(text(data.id));
        return;
    }
  };

  const completed = (event: AfterExecuteEventLike): void => {
    // A host may report either name for a delegation that was rewritten.
    const pool = event.tool === "subagent" || event.tool === "oc_delegate" ? "static" : classifyToolCall(event);
    if (!pool) return;
    const failed = event.status === "error";
    const running = failed || pool === "static" ? undefined : runningShell(event.result);
    const child = !failed && pool === "static" ? runningChild(event.result) : undefined;
    if (running?.shellID && ended.get(running.shellID)) return;
    const candidates = [...active].filter(
      (lease) =>
        lease.pool === pool &&
        // The success event may have promoted the lease before its shell or child ID was known.
        (!lease.background || (!lease.codemode &&
          ((!!running?.shellID && !lease.shellID) || (!!child && !lease.childSessionID)))) &&
        lease.sessionID === event.sessionID &&
        lease.callID === callIDOf(event) &&
        lease.codemode === (event.codemode === true),
    );
    // Parallel Code Mode calls can share a call ID; the command tells them apart.
    const command = workOf(event.input);
    const lease =
      candidates.find((item) => running?.shellID && item.shellID === running.shellID) ??
      candidates.find((item) => item.command === command) ??
      candidates[0];
    if (!lease) return;
    if (child) {
      if (ended.has(child)) return release(lease);
      lease.background = true;
      lease.childSessionID = child;
      return;
    }
    if (!running) return release(lease);
    lease.background = true;
    lease.shellID ??= running.shellID;
    if (lease.shellID && ended.has(lease.shellID)) release(lease);
  };

  const reconcileIdle: ResourceGate["reconcileIdle"] = (sessionID, background) => {
    if (disposed || isAutomationSessionID(sessionID)) return 0;
    const shells = background.filter((job) => job.kind === "shell");
    const running = new Set(shells.map((job) => job.shellID));
    // A lease that never learned its shell ID may be any of the listed shells.
    const gone = (lease: Lease): boolean => (lease.shellID ? !running.has(lease.shellID) : shells.length === 0);
    // Static leases end with their child session, not with a shell.
    const stale = [...active].filter(
      (lease) => lease.pool !== "static" && lease.background && lease.sessionID === sessionID && gone(lease),
    );
    stale.forEach(release);
    return stale.length;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    slots.dispose();
    ended.clear();
    options.signal?.removeEventListener("abort", dispose);
  };
  if (options.signal?.aborted) dispose();
  else options.signal?.addEventListener("abort", dispose, { once: true });

  return {
    wrapBefore: (baseHook) => async (event: BeforeExecuteEventLike) => {
      await baseHook(event);
      if (isAutomationSessionID(event.sessionID)) return;
      const pool = classifyToolCall(event);
      if (!pool) return;
      const command = workOf(event.input);
      const childSessionID = pool === "static" && isRecord(event.input) ? text(event.input.sessionID) : "";
      if (childSessionID) ended.delete(childSessionID);
      await slots.acquire({
        pool,
        sessionID: event.sessionID,
        callID: callIDOf(event),
        codemode: event.codemode === true,
        ...(command !== undefined ? { command } : {}),
        ...(childSessionID ? { childSessionID } : {}),
        requestedAt: Date.now(),
      }).catch((error: unknown) => {
        if (pool === "static") rollbackTrackedCall(event);
        throw error;
      });
    },
    wrapAfter: (baseHook) => async (event) => {
      if (!isAutomationSessionID(event.sessionID)) completed(event);
      await baseHook(event);
    },
    handleEvent,
    reconcileIdle,
    onReconnect: slots.onReconnect,
    releaseStaticChild: (childSessionID) => releaseStaticChild(childSessionID),
    renewStaticChild: (childSessionID) => renew((lease) => lease.childSessionID === childSessionID),
    snapshot: slots.snapshot,
    dispose,
  };
}
