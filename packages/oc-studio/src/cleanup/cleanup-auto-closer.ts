/** Runs project-close cleanup after a session that used scratch completes cleanly. */
import type { AutoCloseOptions, AutoCloseResult } from "./cleanup-auto-close.js";

const MAX_PENDING = 512;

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
  signal?: AbortSignal;
}

export function createAutoCloser(options: AutoCloserOptions) {
  const { scratch, engine, isBusy, signal } = options;
  /** Completed sessions whose close has not happened yet. */
  const pending = new Set<string>();
  let chain: Promise<void> = Promise.resolve();

  const close = async (sessionID: string): Promise<void> => {
    // The child that just ended must be recorded as finished before the scan.
    await scratch.flush();
    let blocked = false;
    let busy = false;
    for (const { workspaceRoot, projectId } of scratch.sessionProjects(sessionID)) {
      if (!pending.has(sessionID) || signal?.aborted || isBusy()) return;
      const result = await engine.autoClose(workspaceRoot, projectId, { sessionID, ...(signal ? { signal } : {}) });
      busy ||= result.busy;
      blocked ||= result.blockers.length > 0;
    }
    if (busy) return;
    pending.delete(sessionID);
    // A blocked project, such as one not delivered yet, is remembered for the session's next completion.
    if (!blocked) scratch.forgetSession(sessionID);
  };
  // Deferred, so the lifecycle has released this session's workers by the time they are counted.
  const schedule = (sessionID: string): void => {
    chain = chain.then(() => close(sessionID)).catch(() => undefined);
  };

  return {
    /** A failed or interrupted run keeps its scratch for recovery. */
    onTerminal(sessionID: string, status: "completed" | "failed" | "interrupted"): void {
      if (status !== "completed" || scratch.sessionProjects(sessionID).length === 0) {
        pending.delete(sessionID);
        return;
      }
      pending.add(sessionID);
      if (pending.size > MAX_PENDING) pending.delete(pending.values().next().value!);
      schedule(sessionID);
    },
    /** A session that runs again is not closed until it completes again. */
    onStarted(sessionID: string): void {
      pending.delete(sessionID);
    },
    /** Call whenever a tracked worker may have finished; deferred closes run once none is left. */
    onWorkersIdle(): void {
      for (const sessionID of pending) schedule(sessionID);
    },
    drain: (): Promise<void> => chain,
  };
}
