/** Which workspace files matter most when the asset scan or page is bounded. */
/** True for intermediate folders such as `reel-work`. */
export declare function isWorkDirSegment(segment: string): boolean;
/** True for files inside a `*-work/` folder below an output or source directory. */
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