/** In-process write lock per config file, shared by every read-modify-write of `oc-studio.json`. */
export declare const CONFIG_LOCK_WAIT_MS = 10000;
export declare class ConfigLockTimeoutError extends Error {
}
/** Runs `task` after earlier holders of `path`; a task still waiting after `waitMs` never runs. */
export declare function withConfigWriteLock<T>(path: string, task: () => T | Promise<T>, waitMs?: number): Promise<T>;
//# sourceMappingURL=config-write-lock.d.ts.map