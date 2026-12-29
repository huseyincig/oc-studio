/** Bounded, link-free directory walk. File lists come from `readdirSync` alone. */
import { readdirSync } from "node:fs";
import type { Dirent } from "node:fs";
import { join } from "node:path";
import { CLEANUP_LIMITS, QUARANTINE_DIR, WORK_DIR } from "./cleanup-types.js";

const HEAVY_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git"]);

export interface Walked {
  /** Relative to the walked base, forward slashes. */
  rel: string;
  link: boolean;
}

export interface Walk {
  files: Walked[];
  problem?: string;
}

export function walk(base: string, inProject: boolean): Walk {
  const result: Walk = { files: [] };
  let seen = 0;
  const visit = (parts: string[]): void => {
    if (result.problem) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(join(base, ...parts), { withFileTypes: true });
    } catch {
      result.problem = "a folder could not be read.";
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if ((seen += 1) > CLEANUP_LIMITS.maxScanEntries) {
        result.problem = "the project is too large to scan completely.";
        return;
      }
      const name = entry.name.toLowerCase();
      const next = [...parts, entry.name];
      // Owned by the oc-inkscape server.
      if (name === ".oc-inkscape") continue;
      if (inProject && parts.length === 1 && parts[0] === WORK_DIR && name === QUARANTINE_DIR) continue;
      if (!entry.isDirectory()) result.files.push({ rel: next.join("/"), link: !entry.isFile() });
      else if (parts[0] === WORK_DIR || !HEAVY_DIRS.has(name)) {
        if (next.length > CLEANUP_LIMITS.maxDepth) result.problem = "the folder tree is too deep.";
        else visit(next);
      }
    }
  };
  visit([]);
  return result;
}
