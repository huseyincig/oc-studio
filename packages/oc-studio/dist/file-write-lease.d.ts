import type { AfterExecuteHook, BeforeExecuteEventLike, BeforeExecuteHook } from "./delegation-types.js";
export interface FileWriteLeaseOptions {
    workspaceDir: string;
    /** The directory a session's relative paths are written under. */
    resolveWorkspaceDir?: (sessionID: string) => Promise<string> | string;
    graceMs?: number | undefined;
    ttlMs?: number;
    maxLeases?: number;
    platform?: NodeJS.Platform;
}
export interface FileWriteLease {
    wrapBefore(baseHook: BeforeExecuteHook): BeforeExecuteHook;
    wrapAfter(baseHook: AfterExecuteHook): AfterExecuteHook;
    handleEvent(event: unknown): void;
    dispose(): void;
}
/** The files a tool call is about to write, as given; empty when it names none. */
export declare function writeTargetsOf(call: Pick<BeforeExecuteEventLike, "tool" | "input" | "info">): string[];
export declare function createFileWriteLease(options: FileWriteLeaseOptions): FileWriteLease;
//# sourceMappingURL=file-write-lease.d.ts.map