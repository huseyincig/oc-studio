/** Runs project-close cleanup after a session that used scratch completes cleanly. */
import { NOT_DELIVERED } from "./cleanup-auto-close.js";
import type { AutoCloseOptions, AutoCloseResult } from "./cleanup-auto-close.js";

const MAX_PENDING = 512;
const MAX_WARNING_CHARS = 300;
/** The longest the host is held while a close runs inside an execution. */
const CLOSE_DEADLINE_MS = 2_000;

export interface AutoCloserOptions {
  scratch: {
    sessionProjects(sessionID: string): ReadonlyArray<{ workspaceRoot: string; projectId: string }>;
    forgetSession(sessionID: string): void;
    flush(): Promise<void>;
  };
  engine: {
    autoClose(workspaceRoot: string, projectId: string, how?: AutoCloseOptions): Promise<AutoCloseResult>;
  };
  /** True while any delegated worker is tracked. */
  isBusy: () => boolean;
}

/** Waits for `work`, which never rejects, but no longer than `ms`. */
const within = (work: Promise<void>, ms: number): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void work.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });

export function createAutoCloser(options: AutoCloserOptions) {
  const { scratch, engine, isBusy } = options;
  const warned = new Set<string>();
  const warnSkipped = (sessionID: string, reason: string, project = ""): void => {
    const key = JSON.stringify([sessionID, project, reason]);
    if (reason === NOT_DELIVERED || warned.has(key)) return;
    warned.add(key);
    if (warned.size > MAX_PENDING) warned.delete(warned.values().next().value!);
    console.warn(`[oc-studio] Scratch auto-close skipped: ${reason}`.slice(0, MAX_WARNING_CHARS));
  };
  // Its own signal: the plugin's event-stream abort must not cut off a close that is about to finish.
  const controller = new AbortController();
  const { signal } = controller;
  /** Completed sessions whose close has not happened yet. */
  const pending = new Set<string>();
  let chain: Promise<void> = Promise.resolve();

  const close = async (sessionID: string): Promise<void> => {
    // The child that just ended must be recorded as finished before the scan.
    await scratch.flush();
    let blocked = false;
    let busy = false;
    for (const { workspaceRoot, projectId } of scratch.sessionProjects(sessionID)) {
      if (!pending.has(sessionID)) return;
      if (signal.aborted) return warnSkipped(sessionID, "the plugin is shutting down.");
      if (isBusy()) return warnSkipped(sessionID, "a delegated worker is still active.");
      const result = await engine.autoClose(workspaceRoot, projectId, { sessionID, signal });
      busy ||= result.busy;
      blocked ||= result.blockers.length > 0;
      const blocker = result.blockers[0]
        ?? (result.busy ? (result.skipped[0]?.reason ?? "the project is busy.") : undefined);
      if (blocker) warnSkipped(sessionID, blocker, JSON.stringify([workspaceRoot, projectId]));
    }
    if (busy) return;
    pending.delete(sessionID);
    // A blocked project, such as one not delivered yet, is remembered for the session's next completion.
    if (!blocked) scratch.forgetSession(sessionID);
  };
  // Deferred, so the lifecycle has released this session's workers by the time they are counted.
  const schedule = (sessionID: string): void => {
    chain = chain.then(() => close(sessionID))
      .catch((error: unknown) => warnSkipped(sessionID, error instanceof Error ? error.message : String(error)));
  };
  const enqueue = (sessionID: string): void => {
    pending.add(sessionID);
    if (pending.size > MAX_PENDING) pending.delete(pending.values().next().value!);
    schedule(sessionID);
  };

  return {
    /** A failed or interrupted run keeps its scratch for recovery. */
    onTerminal(sessionID: string, status: "completed" | "failed" | "interrupted"): void {
      if (status !== "completed" || scratch.sessionProjects(sessionID).length === 0) {
        pending.delete(sessionID);
        return;
      }
      enqueue(sessionID);
    },
    /** For a session about to go idle: a short-lived host may exit before its terminal event is handled. */
    closeNow(sessionID: string): Promise<void> {
      if (signal.aborted || scratch.sessionProjects(sessionID).length === 0) return Promise.resolve();
      enqueue(sessionID);
      return within(chain, CLOSE_DEADLINE_MS);
    },
    /** A session that runs again is not closed until it completes again. */
    onStarted(sessionID: string): void {
      pending.delete(sessionID);
    },
    /** Call whenever a tracked worker may have finished; deferred closes run once none is left. */
    onWorkersIdle(): void {
      for (const sessionID of pending) schedule(sessionID);
    },
    /** Stops an open close after its current file. */
    abort: (): void => controller.abort(),
    drain: (deadlineMs?: number): Promise<void> => (deadlineMs === undefined ? chain : within(chain, deadlineMs)),
  };
}
