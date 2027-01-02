/** Host-storage provenance. Nothing an agent can write is ever trusted here. */
import { createHash } from "node:crypto";
import { isBackupPath, isSafeName, isScratchName } from "./cleanup-paths.js";
import { BACKUP_RECORD_ID, CleanupRefusal, WORK_DIR } from "./cleanup-types.js";
const CHILD_INDEX_KEY = "cleanup:v1:children";
const MAX_CHILDREN = 512;
export const cleanupStorageKey = (canonicalRoot) => `cleanup:v1:${createHash("sha256").update(canonicalRoot).digest("hex").slice(0, 32)}`;
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
const strings = (value, keys) => keys.every((key) => typeof value[key] === "string" && value[key] !== "");
const numbers = (value, keys) => keys.every((key) => Number.isFinite(value[key]));
/** A safe `.oc-work/<callId>/...` path, or a HyperFrames backup for their own record. */
function isOrigin(path, callId) {
    if (typeof path !== "string")
        return false;
    if (callId === BACKUP_RECORD_ID)
        return isBackupPath(path);
    const [work, root, ...rest] = path.split("/");
    return work === WORK_DIR && root === callId && rest.length > 0 && rest.every(isScratchName);
}
const isId = (value) => typeof value === "string" && /^[a-f0-9]{8,64}$/.test(value);
function isEntry(value, callId) {
    return isRecord(value) && isId(value.id) && isOrigin(value.originRel, callId)
        && typeof value.name === "string" && isScratchName(value.name)
        && strings(value, ["dev", "ino", "sha256"]) && numbers(value, ["size", "quarantinedAt"]);
}
function isIntent(value, callId) {
    if (!isRecord(value) || !["quarantine", "restore", "purge"].includes(String(value.op)))
        return false;
    const name = String(value.quarantineName).split("/");
    return isId(value.quarantineId) && name.length === 2 && name[0] === value.quarantineId && isScratchName(name[1])
        && isOrigin(value.originRel, callId) && strings(value, ["dev", "ino", "sha256"]) && numbers(value, ["size", "at"]);
}
function isRoot(value, canonicalRoot) {
    if (!isRecord(value) || typeof value.callId !== "string" || !isSafeName(value.callId))
        return false;
    const callId = value.callId;
    return value.canonicalProjectRoot === canonicalRoot && strings(value, ["projectId", "rootDev", "rootIno"])
        && numbers(value, ["createdAt"]) && ["active", "terminal", "orphaned"].includes(String(value.state))
        && Array.isArray(value.quarantineEntries) && value.quarantineEntries.every((entry) => isEntry(entry, callId))
        && (value.pendingIntent === undefined || isIntent(value.pendingIntent, callId))
        && (value.parentSessionId === undefined || typeof value.parentSessionId === "string")
        && (value.childOutcome === undefined || ["completed", "failed", "interrupted"].includes(String(value.childOutcome)))
        && (value.restoredPaths === undefined
            || (Array.isArray(value.restoredPaths) && value.restoredPaths.every((path) => typeof path === "string")));
}
function isProjectRecord(value, canonicalRoot) {
    if (!isRecord(value) || value.version !== 1 || value.canonicalProjectRoot !== canonicalRoot)
        return false;
    if (!Array.isArray(value.roots) || !value.roots.every((root) => isRoot(root, canonicalRoot)))
        return false;
    return new Set(value.roots.map((root) => root.callId)).size === value.roots.length;
}
export function createProvenanceStore(storage) {
    let chain = Promise.resolve();
    const serial = (task) => {
        const next = chain.then(task, task);
        chain = next.catch(() => undefined);
        return next;
    };
    const read = async (canonicalRoot) => {
        let raw;
        try {
            raw = await storage.get(cleanupStorageKey(canonicalRoot));
        }
        catch {
            return { status: "corrupt" };
        }
        if (raw === undefined || raw === null)
            return { status: "missing" };
        return isProjectRecord(raw, canonicalRoot) ? { status: "ok", record: structuredClone(raw) } : { status: "corrupt" };
    };
    const childIndex = async () => {
        const raw = await storage.get(CHILD_INDEX_KEY);
        return isRecord(raw) ? { ...raw } : {};
    };
    return {
        read,
        /** Atomic read, change and write within this process; a corrupt record is never replaced. */
        update(canonicalRoot, change) {
            return serial(async () => {
                const current = await read(canonicalRoot);
                if (current.status === "corrupt")
                    throw new CleanupRefusal("the provenance record is corrupt.");
                const record = current.status === "ok"
                    ? current.record
                    : { version: 1, canonicalProjectRoot: canonicalRoot, roots: [] };
                change(record);
                await storage.set(cleanupStorageKey(canonicalRoot), record);
            });
        },
        bindChild(childSessionId, canonicalRoot) {
            return serial(async () => {
                const index = await childIndex();
                delete index[childSessionId];
                index[childSessionId] = canonicalRoot;
                for (const key of Object.keys(index).slice(0, -MAX_CHILDREN))
                    delete index[key];
                await storage.set(CHILD_INDEX_KEY, index);
            });
        },
        async childProject(childSessionId) {
            const root = (await childIndex())[childSessionId];
            return typeof root === "string" ? root : undefined;
        },
    };
}
//# sourceMappingURL=cleanup-provenance.js.map