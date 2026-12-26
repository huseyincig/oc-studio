/** Which workspace files matter most when the asset scan or page is bounded. */

const WORK_ROOTS: ReadonlySet<string> = new Set(["exports", "outputs", "deliverables", "sources"]);
/** Page share in percent reserved for each asset rank; work files get none. */
const RANK_SHARES: readonly number[] = [35, 10, 15, 25, 10, 0];

/** Segments of a directory path, without a leading `projects/<id>/`. */
function scopedSegments(relDir: string): string[] {
  const segments = relDir.split(/[\\/]/).filter((part) => part !== "" && part !== ".");
  const scoped = segments[0]?.toLowerCase() === "projects" ? segments.slice(2) : segments;
  return scoped.map((part) => part.toLowerCase());
}

function directoryOfFile(relPath: string): string {
  return relPath.split(/[\\/]/).slice(0, -1).join("/");
}

function isWorkDir(segments: readonly string[]): boolean {
  return WORK_ROOTS.has(segments[0] ?? "") && segments.slice(1).some(isWorkDirSegment);
}

/** True for intermediate folders such as `reel-work`. */
export function isWorkDirSegment(segment: string): boolean {
  return /^.+-work$/i.test(segment);
}

/** True for files inside a `*-work/` folder below an output or source directory. */
export function isWorkPath(relPath: string): boolean {
  return isWorkDir(scopedSegments(directoryOfFile(relPath)));
}

/** 0 deliverables, 1 brand, 2 assets, 3 exports, 4 everything else, 5 work files. */
export function assetRank(relPath: string): number {
  const segments = scopedSegments(directoryOfFile(relPath));
  if (isWorkDir(segments)) return 5;
  switch (segments[0]) {
    case "deliverables":
    case "outputs":
      return 0;
    case "brand":
      return 1;
    case "assets":
      return 2;
    case "exports":
      return 3;
    default:
      return 4;
  }
}

/** Directory scan order, lowest first; containers lead so their children are known early. */
export function scanRank(relDir: string): number {
  const segments = scopedSegments(relDir);
  if (segments.length === 0 || (segments.length === 1 && segments[0] === "projects")) return 0;
  if (isWorkDir(segments)) return 6;
  switch (segments[0]) {
    case "deliverables":
    case "outputs":
      return 1;
    case "brand":
      return 2;
    case "exports":
      return 3;
    case "assets":
      return 4;
    default:
      return 5;
  }
}

/** A page of at most `limit` items that no single rank can crowd out, in the incoming order. */
export function selectByPriority<T extends { path: string }>(newestFirst: T[], limit: number): T[] {
  const ranks: T[][] = RANK_SHARES.map(() => []);
  for (const item of newestFirst) ranks[assetRank(item.path)]!.push(item);
  const selected = new Set<T>();
  const take = (items: T[], count: number): void => {
    for (const item of items) {
      if (count <= 0 || selected.size >= limit) return;
      if (selected.has(item)) continue;
      selected.add(item);
      count -= 1;
    }
  };
  ranks.forEach((items, rank) => take(items, Math.floor((limit * RANK_SHARES[rank]!) / 100)));
  for (const items of ranks) take(items, limit);
  return newestFirst.filter((item) => selected.has(item));
}
