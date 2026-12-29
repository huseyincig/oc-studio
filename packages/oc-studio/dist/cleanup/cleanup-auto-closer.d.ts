import type { AutoCloseOptions, AutoCloseResult } from "./cleanup-auto-close.js";
export interface AutoCloserOptions {
    scratch: {
        sessionProjects(sessionID: string): ReadonlyArray<{
            workspaceRoot: string;
            projectId: string;
        }>;
        forgetSession(sessionID: string): void;
        flush(): Promise<void>;
    };
    engine: {
        autoClose(workspaceRoot: string, projectId: string, how?: AutoCloseOptions): Promise<AutoCloseResult>;
    };
    /** True while any delegated worker is tracked. */
    isBusy: () => boolean;
}
export declare function createAutoCloser(options: AutoCloserOptions): {
    /** A failed or interrupted run keeps its scratch for recovery. */
    onTerminal(sessionID: string, status: "completed" | "failed" | "interrupted"): void;
    /** For a session about to go idle: a short-lived host may exit before its terminal event is handled. */
    closeNow(sessionID: string): Promise<void>;
    /** A session that runs again is not closed until it completes again. */
    onStarted(sessionID: string): void;
    /** Call whenever a tracked worker may have finished; deferred closes run once none is left. */
    onWorkersIdle(): void;
    /** Stops an open close after its current file. */
    abort: () => void;
    drain: (deadlineMs?: number) => Promise<void>;
};
//# sourceMappingURL=cleanup-auto-closer.d.ts.map