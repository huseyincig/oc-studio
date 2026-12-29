/** Settles operations a crash interrupted. Anything ambiguous is left untouched and reported. */
import { unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { hashFileAsync } from "./cleanup-hash.js";
import { changeRoot, quarantinePath, removeEmptyDir } from "./cleanup-moves.js";
import { chainIntact, lstatBig, realDirectory } from "./cleanup-paths.js";
import { QUARANTINE_DIR, WORK_DIR } from "./cleanup-types.js";
async function probe(project, parts, path, intent) {
    if (!realDirectory(project.root, parts)) {
        // A missing folder holds nothing; a link in its place is not evidence of anything.
        let current = project.root;
        for (const part of parts) {
            current = join(current, part);
            const stat = lstatBig(current);
            if (!stat)
                return "absent";
            if (!stat.isDirectory())
                return "other";
        }
    }
    const stat = lstatBig(path);
    if (!stat)
        return "absent";
    if (!stat.isFile() || Number(stat.size) !== intent.size || (await hashFileAsync(path)) !== intent.sha256)
        return "other";
    return { inode: `${stat.dev}:${stat.ino}` };
}
async function settle(store, project, root) {
    const intent = root.pendingIntent;
    const [id, name] = intent.quarantineName.split("/");
    const originParts = intent.originRel.split("/");
    const origin = await probe(project, originParts.slice(0, -1), join(project.root, ...originParts), intent);
    const heldPath = quarantinePath(project, id, name);
    const held = await probe(project, [WORK_DIR, QUARANTINE_DIR, id], heldPath, intent);
    const isMoved = (side) => typeof side === "object" && side.inode === `${intent.dev}:${intent.ino}`;
    const entry = {
        id, name, originRel: intent.originRel, dev: intent.dev, ino: intent.ino, size: intent.size,
        sha256: intent.sha256, quarantinedAt: intent.at,
    };
    let keep;
    if (intent.op === "quarantine") {
        if (origin === "absent" && isMoved(held))
            keep = true;
        else if (held === "absent" && isMoved(origin))
            keep = false;
        else
            return false;
    }
    else if (intent.op === "restore") {
        if (typeof origin === "object" && isMoved(held)) {
            // Linked or copied, but the quarantine name was not removed yet.
            const stat = lstatBig(heldPath);
            if (!chainIntact(project, [WORK_DIR, QUARANTINE_DIR, id]) || `${stat?.dev}:${stat?.ino}` !== `${intent.dev}:${intent.ino}`) {
                return false;
            }
            unlinkSync(heldPath);
            keep = false;
        }
        else if (typeof origin === "object" && held === "absent")
            keep = false;
        else if (origin === "absent" && isMoved(held))
            keep = true;
        else
            return false;
    }
    else if (held === "absent")
        keep = false;
    else if (isMoved(held))
        keep = true;
    else
        return false;
    if (!keep)
        removeEmptyDir(dirname(heldPath));
    await changeRoot(store, project, root.callId, (current) => {
        current.quarantineEntries = [
            ...current.quarantineEntries.filter((item) => item.id !== id),
            ...(keep ? [current.quarantineEntries.find((item) => item.id === id) ?? entry] : []),
        ];
        delete current.pendingIntent;
    });
    return true;
}
/** Returns the anomalies that keep the project read-only. Call while holding the project lock. */
export async function reconcileJournal(store, project) {
    const current = await store.read(project.root);
    if (current.status !== "ok")
        return [];
    const anomalies = [];
    for (const root of current.record.roots) {
        if (!root.pendingIntent)
            continue;
        let settled = false;
        try {
            settled = await settle(store, project, root);
        }
        catch {
            settled = false;
        }
        if (!settled)
            anomalies.push(`unfinished ${root.pendingIntent.op} of ${root.pendingIntent.originRel} needs a human check.`);
    }
    return anomalies;
}
//# sourceMappingURL=cleanup-journal.js.map