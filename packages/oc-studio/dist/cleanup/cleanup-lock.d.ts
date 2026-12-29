import type { ProjectTarget } from "./cleanup-types.js";
interface Owner {
    pid?: unknown;
    host?: unknown;
    token?: unknown;
}
/** Moves a dead process's lock aside atomically; a lock that changed meanwhile is put back. */
export declare function removeStaleLock(path: string, stale: Owner, token: string): void;
export declare function withProjectLock<T>(project: ProjectTarget, task: () => Promise<T>): Promise<T>;
export {};
//# sourceMappingURL=cleanup-lock.d.ts.map