/** Bounded, priority-ordered queue of directories for the asset scan. */
import { relative, sep } from "node:path";
import { parseProjectPath, scanRank } from "./asset-priority.js";
const MAX_SCAN_DIRS = 5000;
/** Directories waiting to be read: by `scanRank`, newest project id first, then by path. */
export function createScanQueue(root) {
    const entries = [];
    const accepted = new Set();
    let capped = false;
    const compare = (a, b) => a.rank - b.rank || b.project.localeCompare(a.project) || a.path.localeCompare(b.path);
    return {
        /** Accepts each path once, up to the cap across waiting and already read ones. */
        push(path, depth) {
            if (accepted.has(path))
                return;
            if (accepted.size >= MAX_SCAN_DIRS) {
                capped = true;
                return;
            }
            accepted.add(path);
            const relativeDir = relative(root, path).split(sep).join("/");
            const parsed = parseProjectPath(relativeDir);
            // Slug before channel, so newer campaigns lead whichever channel holds them.
            const project = parsed ? `${parsed.slug}\0${parsed.channel ?? ""}` : "";
            const entry = { path, depth, rank: scanRank(relativeDir), project };
            let low = 0;
            let high = entries.length;
            while (low < high) {
                const middle = (low + high) >> 1;
                if (compare(entries[middle], entry) <= 0)
                    low = middle + 1;
                else
                    high = middle;
            }
            entries.splice(low, 0, entry);
        },
        shift: () => entries.shift(),
        /** True once a directory was refused. */
        get capped() {
            return capped;
        },
    };
}
//# sourceMappingURL=asset-scan-queue.js.map