import type { AfterExecuteHook, BeforeExecuteEventLike, BeforeExecuteHook } from "./delegation-types.js";
import type { ActiveWrite } from "./rpc-resource-gate.js";
export interface FileWriteLeaseOptions {
    workspaceDir: string;
    /** The directory a session's relative paths are written under. */
    resolveWorkspaceDir?: (sessionID: string) => Promise<string> | string;
    graceMs?: number | undefined;
    ttlMs?: number;
    maxLeases?: number;
    platform?: NodeJS.Platform;
    /** A lease or a waiter was added or removed. */
    onChange?: () => void;
}
/** Folds a burst of calls in one turn into a single `notify`. */
export declare function coalesced(notify: () => void): () => void;
export interface FileWriteLease {
    wrapBefore(baseHook: BeforeExecuteHook): BeforeExecuteHook;
    wrapAfter(baseHook: AfterExecuteHook): AfterExecuteHook;
    handleEvent(event: unknown): void;
    /** Held writes, the most contended first; never exposes host paths. */
    snapshot(): ActiveWrite[];
    /** True while a write under this canonical directory is held or waiting. */
    touches(directory: string): boolean;
    dispose(): void;
}
/** The files a tool call is about to write, as given; empty when it names none. */
export declare function writeTargetsOf(call: Pick<BeforeExecuteEventLike, "tool" | "input" | "info">): string[];
export declare function createFileWriteLease(options: FileWriteLeaseOptions): FileWriteLease;
//# sourceMappingURL=file-write-lease.d.ts.map