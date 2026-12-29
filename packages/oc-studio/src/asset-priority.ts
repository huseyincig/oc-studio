/** Which workspace files matter most when the asset scan or page is bounded. */

const WORK_ROOTS: ReadonlySet<string> = new Set(["exports", "outputs", "deliverables", "sources"]);
/** Page share in percent reserved for each asset rank; work files get none. */
const RANK_SHARES: readonly number[] = [35, 10, 15, 25, 10, 0];

/** Top-level folders whose `projects/` subfolder is ordinary content, not a channel's campaigns. */
const AREA_ROOTS: ReadonlySet<string> = new Set([...WORK_ROOTS, "assets", "research", "brand", "projects", "capture"]);

/** Directory names skipped at every recursion depth during asset scans. */
export const SKIP_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  "dist",
  "build",
  ".cache",
  ".opencode",
  ".hyperframes",
  "coverage",
  "__pycache__",
  ".venv",
  "target",
]);

/** Whether a folder name may be one segment of a project id. */
function isIdSegment(segment: string): boolean {
  return segment !== "" && !segment.startsWith(".") && !segment.includes("..") && !/[/\\\0:]/.test(segment);
}

/** Whether a top-level folder name may be a client or channel workspace. */
export function isChannelSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  // One letter could be read as a Windows drive prefix.
  return segment.length >= 2 && isIdSegment(segment) && !SKIP_DIRS.has(lower) && !AREA_ROOTS.has(lower);
}

export interface ProjectLocation {
  channel: string | undefined;
  slug: string;
  /** Workspace-relative project folder. */
  projectRoot: string;
}

export interface ProjectPath extends ProjectLocation {
  /** `<slug>`, or `<channel>:<slug>` inside a channel. */
  id: string;
  prefixSegments: 2 | 3;
}

function locate(channel: string | undefined, slug: string): ProjectLocation {
  return { channel, slug, projectRoot: channel === undefined ? `projects/${slug}` : `${channel}/projects/${slug}` };
}

/** Reads a project id, or nothing when either part could leave its folder. */
export function parseProjectId(projectId: string): ProjectLocation | undefined {
  const parts = projectId.split(":");
  const slug = parts.pop()!;
  const channel = parts.shift();
  if (parts.length > 0 || !isIdSegment(slug)) return undefined;
  if (channel !== undefined && !isChannelSegment(channel)) return undefined;
  return locate(channel, slug);
}

/** The project a workspace-relative path (forward slashes) is, or lies under. */
export function parseProjectPath(relPath: string): ProjectPath | undefined {
  const [first = "", second, third] = relPath.split("/");
  if (first === "projects") {
    if (second === undefined || !isIdSegment(second)) return undefined;
    return { ...locate(undefined, second), id: second, prefixSegments: 2 };
  }
  if (second !== "projects" || third === undefined || !isChannelSegment(first) || !isIdSegment(third)) return undefined;
  return { ...locate(first, third), id: `${first}:${third}`, prefixSegments: 3 };
}

/** Length of a leading `projects/<id>` or `<channel>/projects/<id>`, or 0 when there is none. */
export function projectPrefixLength(segments: readonly string[]): number {
  if (segments[0]?.toLowerCase() === "projects") return 2;
  const nested =
    segments.length >= 3 && segments[1]!.toLowerCase() === "projects" && isChannelSegment(segments[0]!);
  return nested ? 3 : 0;
}

/** Segments of a directory path, without its leading project folders. */
function scopedSegments(relDir: string): string[] {
  const segments = relDir.split(/[\\/]/).filter((part) => part !== "" && part !== ".");
  return segments.slice(projectPrefixLength(segments)).map((part) => part.toLowerCase());
}

function directoryOfFile(relPath: string): string {
  return relPath.split(/[\\/]/).slice(0, -1).join("/");
}

/** Takes {@link scopedSegments}, so `assets/work` is matched at the workspace or project root only. */
function isWorkDir(segments: readonly string[]): boolean {
  if (segments[0] === "assets" && segments[1] === "work") return true;
  return WORK_ROOTS.has(segments[0] ?? "") && segments.slice(1).some(isWorkDirSegment);
}

/** True for intermediate folders such as `reel-work`. */
export function isWorkDirSegment(segment: string): boolean {
  return /^.+-work$/i.test(segment);
}

/** True for files inside `assets/work/`, or a `*-work/` folder below an output or source directory. */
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
  if (segments.length === 2 && segments[1] === "projects" && isChannelSegment(segments[0]!)) return 0;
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
