import { existsSync, lstatSync, readdirSync, statSync } from "node:fs";
import type { Dirent } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import {
  SKIP_DIRS, isChannelSegment, isWorkDirSegment, parseProjectId, projectPrefixLength, selectByPriority,
} from "./asset-priority.js";
import { createScanQueue } from "./asset-scan-queue.js";
import {
  canonicalizeWithExistingParents,
  escapesRelativePath,
  isCanonicalPathInside,
  isRealPathContained,
  realpathOrUndefined,
  resolveWorkspacePath,
} from "./path-containment.js";
import { enrichAssets, isLineageMasterPath, projectOf } from "./workspace-asset-lineage.js";

export { escapesRelativePath, isPathInsideWorkspace, resolveWorkspacePath } from "./path-containment.js";
export { SKIP_DIRS } from "./asset-priority.js";

/** Media and document kinds recognized in workspace asset listings. */
export type AssetKind = "image" | "video" | "audio" | "web" | "document";

/** Semantic role used to present workspace assets in the Studio. */
export type AssetRole = "master" | "export" | "brand";

/** A file discovered inside the workspace. */
export interface WorkspaceAsset {
  /** Workspace-relative path with forward slashes. */
  path: string;
  /** Absolute filesystem path with forward slashes. */
  absolutePath: string;
  kind: AssetKind;
  sizeBytes: number;
  modifiedAt?: string;
  /** Path of a paired previewable export or source master. */
  companionPreview?: string;
  /** Role of the asset within source/export pairing. */
  assetRole?: AssetRole;
  /** Parent directory relative to the workspace root, or `.` at the root. */
  directory?: string;
  /** Campaign project id when the asset lives under `projects/<id>/...`. */
  project?: string;
  /** Path of the one native master this derivative was exported from. */
  sourceMaster?: string;
  /** Set when `sourceMaster` changed after this derivative was written. */
  sourceNewer?: boolean;
}

/** Extension (without dot, lowercase) to asset kind mapping. */
export const ASSET_EXTENSIONS: Readonly<Record<string, AssetKind>> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  avif: "image",
  bmp: "image",
  ico: "image",
  tif: "image",
  tiff: "image",
  heic: "image",
  heif: "image",
  xcf: "image",
  kra: "image",
  psd: "image",
  ai: "image",
  fig: "image",
  pen: "image",
  mp4: "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  avi: "video",
  m4v: "video",
  mpg: "video",
  mpeg: "video",
  aep: "video",
  prproj: "video",
  fcpxml: "video",
  kdenlive: "video",
  mlt: "video",
  veg: "video",
  drp: "video",
  edl: "video",
  otio: "video",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  m4a: "audio",
  flac: "audio",
  aac: "audio",
  opus: "audio",
  html: "web",
  htm: "web",
  pdf: "document",
  typ: "document",
  txt: "document",
  md: "document",
  doc: "document",
  docx: "document",
  xls: "document",
  xlsx: "document",
  ppt: "document",
  pptx: "document",
  csv: "document",
  rtf: "document",
  odt: "document",
  epub: "document",
  srt: "document",
  ass: "document",
  vtt: "document",
  json: "document",
  xml: "document",
  // Binary 3D, HDRI, design and font files must not be "image": the Desktop preview cannot decode them.
  glb: "document",
  gltf: "document",
  hdr: "document",
  exr: "document",
  ktx2: "document",
  sketch: "document",
  deck: "document",
  ttf: "document",
  otf: "document",
  woff: "document",
  woff2: "document",
};

const TOOL_SCRATCH_DIR = /^(?:\.oc-work|crop_test.*)$/i;
const CAPTURE_DIR = /^(?:qc|snap)-/i;
const WORK_ROOTS: ReadonlySet<string> = new Set(["exports", "outputs", "deliverables", "sources", "research"]);
const CAPTURE_ROOTS: ReadonlySet<string> = new Set(["exports", "sources", "research"]);

/**
 * Whether a scan should not descend into this workspace-relative directory.
 * `*-work`, `qc-*` and `snap-*` are ordinary names outside the working folders
 * (`assets/client-work`), and a campaign id is never treated as temporary.
 */
export function isSkippedAssetDir(relativeDir: string): boolean {
  const segments = relativeDir.split(/[\\/]/).filter((part) => part !== "" && part !== ".");
  const name = segments.at(-1);
  if (name === undefined) return false;
  if (SKIP_DIRS.has(name.toLowerCase())) return true;
  const prefix = projectPrefixLength(segments);
  if (prefix > 0 && segments.length === prefix) return false;
  if (TOOL_SCRATCH_DIR.test(name)) return true;
  const scoped = segments.slice(prefix);
  if (scoped.length < 2) return false;
  const root = scoped[0]!.toLowerCase();
  return (WORK_ROOTS.has(root) && isWorkDirSegment(name)) || (CAPTURE_ROOTS.has(root) && CAPTURE_DIR.test(name));
}

const CHANNEL_SUBDIRS = [
  "brand", "assets", "projects", "deliverables", "outputs", "exports", "sources", "research", "capture",
] as const;
export const MAX_CHANNEL_DIRS = 64;
/** Bounds the lookups spent on folders that turn out not to be channels. */
export const MAX_CHANNEL_PROBES = 512;

/** A real directory, not a link, that stays inside the workspace. */
export function isContainedDirectory(rootReal: string, path: string): boolean {
  try {
    if (!lstatSync(path).isDirectory()) return false;
  } catch {
    return false;
  }
  return isRealPathContained(rootReal, path);
}

export interface ChannelDir {
  name: string;
  /** The standard workspace folders the channel has. */
  subdirs: string[];
}

/** The channel's standard folders, or nothing when the name is not a usable channel. */
export function channelDir(root: string, rootReal: string, name: string): ChannelDir | undefined {
  const path = join(root, name);
  if (!isChannelSegment(name) || !isContainedDirectory(rootReal, path)) return undefined;
  const subdirs = CHANNEL_SUBDIRS.filter((subdir) => isContainedDirectory(rootReal, join(path, subdir)));
  return subdirs.length > 0 ? { name, subdirs } : undefined;
}

/**
 * Top-level client or channel workspaces by name, at most {@link MAX_CHANNEL_DIRS}
 * out of the first {@link MAX_CHANNEL_PROBES} candidate folders.
 */
export function listChannelDirs(root: string, rootReal: string): { channels: ChannelDir[]; capped: boolean } {
  const channels: ChannelDir[] = [];
  let entries: Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return { channels, capped: false };
  }
  let probes = 0;
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !isChannelSegment(entry.name)) continue;
    if (probes >= MAX_CHANNEL_PROBES) return { channels, capped: true };
    probes += 1;
    const channel = channelDir(root, rootReal, entry.name);
    if (!channel) continue;
    if (channels.length >= MAX_CHANNEL_DIRS) return { channels, capped: true };
    channels.push(channel);
  }
  return { channels, capped: false };
}

/** Default and maximum number of assets returned by a workspace listing. */
export const MAX_ASSET_LIST_LIMIT = 100;
const MAX_SCANNED_FILES = 5000;

/** Classifies a file path by extension, or returns `undefined` when unknown. */
export function classifyAssetPath(filePath: string): AssetKind | undefined {
  const base = filePath.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return undefined;
  const extension = base.slice(dot + 1).toLowerCase();
  // Avoid classifying multi-part archive tails such as `file.tar.gz` by luck:
  // only the final extension is considered, which is the documented behavior.
  return ASSET_EXTENSIONS[extension];
}

/** Alias for {@link classifyAssetPath}. */
export const classifyAsset = classifyAssetPath;

function canonicalDirKey(dirPath: string): string {
  const resolved = resolve(dirPath);
  return process.platform === "win32" || /^[A-Za-z]:[\\/]|^\\\\/.test(resolved)
    ? resolved.toLowerCase()
    : resolved;
}

type ProjectFilter =
  | { mode: "all" }
  | { mode: "brand" }
  | { mode: "project"; id: string }
  | { mode: "invalid" };

function projectFilterOf(project: string | undefined): ProjectFilter {
  if (project === undefined) return { mode: "all" };
  if (typeof project !== "string") return { mode: "invalid" };
  const trimmed = project.trim();
  if (trimmed.length === 0 || trimmed === "all") return { mode: "all" };
  if (trimmed === "__brand__") return { mode: "brand" };
  return parseProjectId(trimmed) ? { mode: "project", id: trimmed } : { mode: "invalid" };
}

function matchesProjectFilter(asset: WorkspaceAsset, filter: ProjectFilter): boolean {
  if (filter.mode === "all") return true;
  if (filter.mode === "brand") {
    if (asset.project !== undefined) return false;
    const segments = asset.path.split("/");
    const area = segments.length > 2 && isChannelSegment(segments[0]!) ? segments[1]! : segments[0]!;
    return segments.length > 1 && ["brand", "assets"].includes(area.toLowerCase());
  }
  return filter.mode === "project" && asset.project === filter.id;
}

/** Workspace asset page plus the total number of matching assets before limiting. */
export interface WorkspaceAssetListing {
  assets: WorkspaceAsset[];
  totalCount: number;
  /** True when the scan hit its file or directory cap, so results may be incomplete. */
  truncated: boolean;
}

/** Whether a directory can hold assets (or their paired files) for the project filter. */
function isDirInProjectScope(relativeDir: string, filter: ProjectFilter): boolean {
  const segments = relativeDir.split("/");
  if (filter.mode === "brand") {
    return segments[0] !== "projects" && !(segments[1] === "projects" && isChannelSegment(segments[0]!));
  }
  if (filter.mode !== "project") return true;
  if (relativeDir === "") return true;
  const projectRoot = parseProjectId(filter.id)!.projectRoot.split("/");
  return segments.slice(0, projectRoot.length).every((segment, index) => segment === projectRoot[index]);
}

/**
 * Recursively lists recognized assets under the given workspace-relative
 * directories. Missing directories and paths escaping the workspace are
 * skipped silently, skipped directories and overlapping directories are
 * de-duplicated, symlinks are not followed, and results are sorted by
 * modification time (newest first, then path ascending). The page of at most
 * {@link MAX_ASSET_LIST_LIMIT} entries (100 by default) reserves a share per
 * asset rank (see `selectByPriority`). An optional
 * `project` filter accepts `all`/empty, `__brand__`, or a single project id
 * (`<slug>` or `<channel>:<slug>`). Channel workspaces are scanned besides
 * `assetDirs`.
 */
export function listWorkspaceAssetsListing(
  workspaceDir: string,
  assetDirs: readonly string[],
  kind?: AssetKind | "all" | "other" | null,
  limit?: number,
  project?: string,
): WorkspaceAssetListing {
  const filter = projectFilterOf(project);
  if (filter.mode === "invalid") return { assets: [], totalCount: 0, truncated: false };
  const root = resolveWorkspacePath(workspaceDir, ".");
  if (root === undefined) return { assets: [], totalCount: 0, truncated: false };
  const rootReal = realpathOrUndefined(root) ?? realpathOrUndefined(workspaceDir);
  const requested =
    limit === undefined || !Number.isFinite(limit) ? MAX_ASSET_LIST_LIMIT : Math.floor(limit);
  const effectiveLimit = Math.max(0, Math.min(MAX_ASSET_LIST_LIMIT, requested));

  const found = new Map<string, WorkspaceAsset>();
  const hiddenMasters = new Map<string, WorkspaceAsset>();
  const visited = new Set<string>();
  const queue = createScanQueue(root);
  let truncated = false;
  // Rejected before queueing, so unreadable scopes do not use up the directory cap.
  const enqueue = (dirAbsolute: string, depth: number): void => {
    if (depth > 12) return;
    if (!isDirInProjectScope(relative(root, dirAbsolute).split(sep).join("/"), filter)) return;
    queue.push(dirAbsolute, depth);
  };
  const visit = (dirAbsolute: string, depth: number): void => {
    const key = canonicalDirKey(dirAbsolute);
    if (visited.has(key)) return;
    visited.add(key);
    let entries: Dirent[];
    try {
      entries = readdirSync(dirAbsolute, { withFileTypes: true });
    } catch {
      return;
    }
    const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of sorted) {
      if (truncated) return;
      if (entry.isSymbolicLink()) continue;
      const absolute = join(dirAbsolute, entry.name);
      if (entry.isDirectory()) {
        if (isSkippedAssetDir(relative(root, absolute))) continue;
        enqueue(absolute, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const assetKind = classifyAssetPath(entry.name);
      if (assetKind === undefined) continue;
      const matches =
        !kind ||
        kind === "all" ||
        (kind === "other" ? assetKind === "document" || assetKind === "web" : assetKind === kind);
      if (!matches && (!isLineageMasterPath(entry.name) || hiddenMasters.size >= 5000)) continue;
      if (!isRealPathContained(rootReal, absolute)) continue;
      let sizeBytes = 0;
      let modifiedAt: string | undefined;
      try {
        const stat = statSync(absolute);
        sizeBytes = stat.size;
        modifiedAt = stat.mtime.toISOString();
      } catch {
        continue;
      }
      const relativePath = relative(root, absolute).split(sep).join("/");
      if (escapesRelativePath(relativePath)) continue;
      // Other projects' files must not use up the cap.
      if (filter.mode === "project" && projectOf(relativePath) !== filter.id) continue;
      if (matches && found.size >= MAX_SCANNED_FILES && !found.has(absolute)) {
        truncated = true;
        return;
      }
      (matches ? found : hiddenMasters).set(absolute, {
        path: relativePath,
        absolutePath: absolute.replace(/\\/g, "/"),
        kind: assetKind,
        sizeBytes,
        ...(modifiedAt ? { modifiedAt } : {}),
      });
    }
  };

  // Site captures sit beside the standard layout; `projects/<id>/capture` is covered by `projects`.
  const scanDirs = assetDirs?.includes("projects") ? [...assetDirs, "capture", "research/capture"] : assetDirs ?? [];
  for (const dir of scanDirs) {
    if (typeof dir !== "string" || dir.trim().length === 0) continue;
    const resolved = resolveWorkspacePath(workspaceDir, dir);
    if (resolved === undefined) continue;
    const dirReal = canonicalizeWithExistingParents(resolved);
    if (
      rootReal !== undefined &&
      (dirReal === undefined || !isCanonicalPathInside(rootReal, dirReal))
    ) {
      continue;
    }
    const relativeDir = relative(root, resolved).split(sep).join("/");
    if (escapesRelativePath(relativeDir)) continue;
    // A configured directory is the user's choice, so only dependency and build folders are refused.
    if (relativeDir.split("/").some((segment) => SKIP_DIRS.has(segment.toLowerCase()))) continue;
    if (!existsSync(resolved)) continue;
    try {
      if (!statSync(resolved).isDirectory()) continue;
    } catch {
      continue;
    }
    enqueue(resolved, 0);
  }
  let channelsCapped = false;
  if (rootReal !== undefined) {
    let channels: ChannelDir[] = [];
    if (filter.mode === "project") {
      // Looked up directly, so the channel cap cannot hide the selected project.
      const selected = parseProjectId(filter.id)!.channel;
      const channel = selected === undefined ? undefined : channelDir(root, rootReal, selected);
      if (channel) channels = [channel];
    } else {
      ({ channels, capped: channelsCapped } = listChannelDirs(root, rootReal));
    }
    for (const { name, subdirs } of channels) {
      for (const subdir of subdirs) enqueue(join(root, name, subdir), 0);
    }
  }
  for (let next = queue.shift(); next && !truncated; next = queue.shift()) visit(next.path, next.depth);

  const enriched = [...found.values()];
  enrichAssets(enriched, [...hiddenMasters.values()]);
  const matching = enriched
    .filter((asset) => matchesProjectFilter(asset, filter))
    .sort((a, b) => {
      const timeCompare = (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? "");
      return timeCompare !== 0 ? timeCompare : a.path.localeCompare(b.path);
    });
  return {
    assets: selectByPriority(matching, effectiveLimit),
    totalCount: matching.length,
    truncated: truncated || queue.capped || channelsCapped,
  };
}

/** Lists recognized workspace assets (page only); see {@link listWorkspaceAssetsListing} for totals. */
export function listWorkspaceAssets(
  workspaceDir: string,
  assetDirs: readonly string[],
  kind?: AssetKind | "all" | "other" | null,
  limit?: number,
  project?: string,
): WorkspaceAsset[] {
  return listWorkspaceAssetsListing(workspaceDir, assetDirs, kind, limit, project).assets;
}
