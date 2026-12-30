/** In-process write lock per config file, shared by every read-modify-write of `oc-studio.json`. */
export const CONFIG_LOCK_WAIT_MS = 10_000;
export class ConfigLockTimeoutError extends Error {
}
const queues = new Map();
/** Runs `task` after earlier holders of `path`; a task still waiting after `waitMs` never runs. */
export function withConfigWriteLock(path, task, waitMs = CONFIG_LOCK_WAIT_MS) {
    let expired = false;
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
            expired = true;
            reject(new ConfigLockTimeoutError(`Timed out waiting to write ${path}; nothing was written.`));
        }, waitMs);
    });
    const run = (queues.get(path) ?? Promise.resolve()).then(() => {
        clearTimeout(timer);
        // The caller has already been rejected, so this result is never observed.
        return expired ? undefined : task();
    });
    const tail = run.catch(() => undefined).then(() => {
        if (queues.get(path) === tail)
            queues.delete(path);
    });
    queues.set(path, tail);
    return Promise.race([run, deadline]);
}
//# sourceMappingURL=config-write-lock.js.map