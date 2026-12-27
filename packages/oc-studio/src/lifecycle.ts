import type { Plugin } from "@opencode/plugin";
import { isAutomationSessionID } from "./automation-session.js";
import {
  clearDelegationWorkerTracking,
  noteDelegatedChildStarted,
  releaseBackgroundChild,
  releaseIdleSessionWorkers,
} from "./delegation-workers.js";
import type { WorkerChangeHandler } from "./delegation-workers.js";
import type { EffortStateManager } from "./effort-state.js";

/** Session lifecycle and watchdog telemetry events consumed by the plugin. */
export const SESSION_LIFECYCLE_EVENT_TYPES = [
  "session.created",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.deleted",
  "session.reasoning.started",
  "session.reasoning.delta",
  "session.reasoning.ended",
  "session.text.started",
  "session.text.delta",
  "session.text.ended",
  "session.tool.input.started",
  "session.tool.input.delta",
  "session.step.started",
  "session.step.first-token",
  "session.step.streamed",
  "session.step.ended",
  "session.step.failed",
  "session.usage.updated",
  "session.tool.called",
  "session.tool.progress",
  "session.tool.success",
  "session.tool.failed",
  "session.skill.activated",
  "session.shell.started",
  "session.shell.ended",
  "session.compaction.started",
  "session.compaction.ended",
  "session.compaction.failed",
  "session.retry.scheduled",
  "mcp.status.changed",
  "experimental.job.updated",
  "shell.exited",
  "shell.deleted",
] as const;

/** Minimal watchdog surface fed by the lifecycle event stream. */
export interface SessionLifecycleWatchdogLike {
  handleEvent(event: unknown): Promise<void> | void;
  isChildActive?(sessionID: string): boolean;
  suspend?(): void;
  resume?(): void;
}

/** Backoff used when resubscribing a dropped event stream. */
export interface SessionLifecycleReconnectOptions {
  initialDelayMs?: number;
  maxDelayMs?: number;
  /** How long a silent resubscription must survive before it counts as connected. */
  settleMs?: number;
}

export interface SessionLifecycleOptions {
  signal: AbortSignal;
  effortState: EffortStateManager;
  emitState: (sessionID: string) => Promise<void>;
  watchdog?: SessionLifecycleWatchdogLike;
  onWorkerChange?: WorkerChangeHandler;
  onMcpStatusChanged?: () => Promise<void> | void;
  /** Sees every event first, including shell and job events that carry no session. */
  onEvent?: (event: { type: string; data?: unknown }) => void;
  /** The stream is back after a drop; events sent in between are lost. */
  onReconnect?: () => void;
  /** The host named the child that one tool call of a parent session created. */
  onChildBoundByCall?: (parentSessionID: string, callID: string, childSessionID: string) => void;
  /** An execution ended. */
  onTerminalSession?: (
    sessionID: string,
    status: "completed" | "failed" | "interrupted",
    event: { type: string; data?: unknown },
  ) => void;
  onExecutionStarted?: (sessionID: string) => void;
  onSessionDeleted?: (sessionID: string) => void;
  /** Resubscribe when the stream fails or ends without an abort. Off by default. */
  reconnect?: boolean | SessionLifecycleReconnectOptions;
}

function delayOrAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    timer.unref?.();
    signal.addEventListener("abort", done, { once: true });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sessionIDOf(event: unknown): string {
  const data = (event as { data?: unknown }).data;
  return isRecord(data) && typeof data.sessionID === "string" ? data.sessionID : "";
}

function notifyChildBinding(parentID: string, data: unknown, options: SessionLifecycleOptions): void {
  if (!isRecord(data) || !isRecord(data.metadata)) return;
  const childID = data.metadata.sessionID;
  const callID = data.id ?? data.callID;
  if (typeof childID !== "string" || !childID || childID === parentID || isAutomationSessionID(childID)) return;
  if (typeof callID !== "string" || !callID) return;
  try { options.onChildBoundByCall?.(parentID, callID, childID); } catch { /* Best-effort binding. */ }
}

/**
 * Watches terminal execution events and session deletions. Terminal execution
 * events clear only finished workers (background children that are still running
 * are kept) and notify RPC listeners so effort locks
 * and preview history survive across turns; session deletion clears all state.
 */
export async function watchSessionLifecycle(
  ctx: Plugin.Context,
  options: SessionLifecycleOptions,
): Promise<void> {
  const reconnect = options.reconnect === true ? {} : options.reconnect || undefined;
  const initialDelayMs = reconnect?.initialDelayMs ?? 500;
  const maxDelayMs = reconnect?.maxDelayMs ?? 30_000;
  const settleMs = reconnect?.settleMs ?? 5_000;
  let delayMs = initialDelayMs;
  let disconnected = false;
  const connected = (): void => {
    delayMs = initialDelayMs;
    if (!disconnected) return;
    disconnected = false;
    options.watchdog?.resume?.();
    try { options.onReconnect?.(); } catch { /* Observers must never drop the stream. */ }
  };

  while (!options.signal.aborted) {
    let settle: ReturnType<typeof setTimeout> | undefined;
    let failure = "stream ended";
    try {
      const stream = ctx.event.subscribe({
        signal: options.signal,
        types: [...SESSION_LIFECYCLE_EVENT_TYPES],
      });
      if (disconnected) {
        settle = setTimeout(connected, settleMs);
        settle.unref?.();
      }
      for await (const event of stream) {
        if (options.signal.aborted) break;
        connected();
        await handleLifecycleEvent(event, options);
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      clearTimeout(settle);
    }
    // Aborts and, without reconnect, transport closure end the stream quietly.
    if (options.signal.aborted || !reconnect) return;
    disconnected = true;
    options.watchdog?.suspend?.();
    console.warn(
      `[oc-studio] session event stream disconnected (${failure}); resubscribing in ${delayMs}ms`,
    );
    await delayOrAbort(delayMs, options.signal);
    delayMs = Math.min(maxDelayMs, delayMs * 2);
  }
}

async function handleLifecycleEvent(
  event: { type: string; data?: unknown },
  options: SessionLifecycleOptions,
): Promise<void> {
  try { options.onEvent?.(event); } catch { /* Observers must never stop lifecycle cleanup. */ }
  if (event.type === "mcp.status.changed") {
    try { await options.onMcpStatusChanged?.(); } catch { /* Best-effort MCP refresh only. */ }
    return;
  }
  const sid = sessionIDOf(event);
  if (!sid || isAutomationSessionID(sid)) return;
  if (options.watchdog) {
    try {
      const pending = options.watchdog.handleEvent(event);
      if (pending && typeof (pending as Promise<void>).then === "function") {
        void Promise.resolve(pending).catch(() => undefined);
      }
    } catch {
      // Watchdog supervision is best-effort and must never stop lifecycle cleanup.
    }
  }
  if (event.type === "session.tool.progress") {
    notifyChildBinding(sid, event.data, options);
    return;
  }
  if (event.type === "session.execution.started") {
    noteDelegatedChildStarted(options.effortState, sid);
    try { options.onExecutionStarted?.(sid); } catch { /* Observers must never stop the stream. */ }
    return;
  }
  if (event.type === "session.deleted") {
    releaseBackgroundChild(options.effortState, sid, "interrupted", options.onWorkerChange);
    await options.effortState.clearSession(sid);
    clearDelegationWorkerTracking(options.effortState, sid);
    try { options.onSessionDeleted?.(sid); } catch { /* Best-effort campaign cleanup. */ }
    return;
  }
  if (
    event.type === "session.execution.succeeded" ||
    event.type === "session.execution.failed" ||
    event.type === "session.execution.interrupted"
  ) {
    const status =
      event.type === "session.execution.succeeded"
        ? "completed"
        : event.type === "session.execution.failed"
          ? "failed"
          : "interrupted";
    try { options.onTerminalSession?.(sid, status, event); } catch { /* Best-effort campaign update. */ }
    const parents = releaseBackgroundChild(
      options.effortState,
      sid,
      status,
      options.onWorkerChange,
    );
    const keptRunningChildren = releaseIdleSessionWorkers(
      options.effortState,
      sid,
      status,
      (childID) => options.watchdog?.isChildActive?.(childID) === true,
    );
    if (!keptRunningChildren) options.effortState.clearWorkers(sid, status);
    options.effortState.dropChildCache?.(sid);
    // Not awaited: a slow RPC must not delay the queued events that release leases.
    for (const sessionID of new Set([sid, ...parents])) {
      void options.emitState(sessionID)?.catch(() => undefined);
    }
  }
}
