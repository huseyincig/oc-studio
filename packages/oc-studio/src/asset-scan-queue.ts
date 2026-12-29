/** Bounded, priority-ordered queue of directories for the asset scan. */
import { relative, sep } from "node:path";
import { parseProjectPath, scanRank } from "./asset-priority.js";

const MAX_SCAN_DIRS = 5000;

interface ScanEntry {
  path: string;
  depth: number;
  rank: number;
  project: string;
}

/** Directories waiting to be read: by `scanRank`, newest project id first, then by path. */
export function createScanQueue(root: string) {
  const entries: ScanEntry[] = [];
  const accepted = new Set<string>();
  let capped = false;
  const compare = (a: ScanEntry, b: ScanEntry): number =>
    a.rank - b.rank || b.project.localeCompare(a.project) || a.path.localeCompare(b.path);
  return {
    /** Accepts each path once, up to the cap across waiting and already read ones. */
    push(path: string, depth: number): void {
      if (accepted.has(path)) return;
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
        if (compare(entries[middle]!, entry) <= 0) low = middle + 1;
        else high = middle;
      }
      entries.splice(low, 0, entry);
    },
    shift: (): ScanEntry | undefined => entries.shift(),
    /** True once a directory was refused. */
    get capped(): boolean {
      return capped;
    },
  };
}
