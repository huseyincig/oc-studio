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
export declare const ASSET_EXTENSIONS: Readonly<Record<string, AssetKind>>;
/**
 * Whether a scan should not descend into this workspace-relative directory.
 * `*-work`, `qc-*` and `snap-*` are ordinary names outside the working folders
 * (`assets/client-work`), and a campaign id is never treated as temporary.
 */
export declare function isSkippedAssetDir(relativeDir: string): boolean;
export declare const MAX_CHANNEL_DIRS = 64;
/** Bounds the lookups spent on folders that turn out not to be channels. */
export declare const MAX_CHANNEL_PROBES = 512;
/** A real directory, not a link, that stays inside the workspace. */
export declare function isContainedDirectory(rootReal: string, path: string): boolean;
export interface ChannelDir {
    name: string;
    /** The standard workspace folders the channel has. */
    subdirs: string[];
}
/** The channel's standard folders, or nothing when the name is not a usable channel. */
export declare function channelDir(root: string, rootReal: string, name: string): ChannelDir | undefined;
/**
 * Top-level client or channel workspaces by name, at most {@link MAX_CHANNEL_DIRS}
 * out of the first {@link MAX_CHANNEL_PROBES} candidate folders.
 */
export declare function listChannelDirs(root: string, rootReal: string): {
    channels: ChannelDir[];
    capped: boolean;
};
/** Default and maximum number of assets returned by a workspace listing. */
export declare const MAX_ASSET_LIST_LIMIT = 100;
/** Classifies a file path by extension, or returns `undefined` when unknown. */
export declare function classifyAssetPath(filePath: string): AssetKind | undefined;
/** Alias for {@link classifyAssetPath}. */
export declare const classifyAsset: typeof classifyAssetPath;
/** Workspace asset page plus the total number of matching assets before limiting. */
export interface WorkspaceAssetListing {
    assets: WorkspaceAsset[];
    totalCount: number;
    /** True when the scan hit its file or directory cap, so results may be incomplete. */
    truncated: boolean;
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
export declare function listWorkspaceAssetsListing(workspaceDir: string, assetDirs: readonly string[], kind?: AssetKind | "all" | "other" | null, limit?: number, project?: string): WorkspaceAssetListing;
/** Lists recognized workspace assets (page only); see {@link listWorkspaceAssetsListing} for totals. */
export declare function listWorkspaceAssets(workspaceDir: string, assetDirs: readonly string[], kind?: AssetKind | "all" | "other" | null, limit?: number, project?: string): WorkspaceAsset[];
//# sourceMappingURL=workspace-assets.d.ts.map