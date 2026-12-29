/** Which workspace files matter most when the asset scan or page is bounded. */
/** Directory names skipped at every recursion depth during asset scans. */
export declare const SKIP_DIRS: ReadonlySet<string>;
/** Whether a top-level folder name may be a client or channel workspace. */
export declare function isChannelSegment(segment: string): boolean;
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
/** Reads a project id, or nothing when either part could leave its folder. */
export declare function parseProjectId(projectId: string): ProjectLocation | undefined;
/** The project a workspace-relative path (forward slashes) is, or lies under. */
export declare function parseProjectPath(relPath: string): ProjectPath | undefined;
/** Length of a leading `projects/<id>` or `<channel>/projects/<id>`, or 0 when there is none. */
export declare function projectPrefixLength(segments: readonly string[]): number;
/** True for intermediate folders such as `reel-work`. */
export declare function isWorkDirSegment(segment: string): boolean;
/** True for files inside `assets/work/`, or a `*-work/` folder below an output or source directory. */
export declare function isWorkPath(relPath: string): boolean;
/** 0 deliverables, 1 brand, 2 assets, 3 exports, 4 everything else, 5 work files. */
export declare function assetRank(relPath: string): number;
/** Directory scan order, lowest first; containers lead so their children are known early. */
export declare function scanRank(relDir: string): number;
/** A page of at most `limit` items that no single rank can crowd out, in the incoming order. */
export declare function selectByPriority<T extends {
    path: string;
}>(newestFirst: T[], limit: number): T[];
//# sourceMappingURL=asset-priority.d.ts.map