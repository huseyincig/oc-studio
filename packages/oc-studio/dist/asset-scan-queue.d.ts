interface ScanEntry {
    path: string;
    depth: number;
    rank: number;
    project: string;
}
/** Directories waiting to be read: by `scanRank`, newest project id first, then by path. */
export declare function createScanQueue(root: string): {
    /** Accepts each path once, up to the cap across waiting and already read ones. */
    push(path: string, depth: number): void;
    shift: () => ScanEntry | undefined;
    /** True once a directory was refused. */
    readonly capped: boolean;
};
export {};
//# sourceMappingURL=asset-scan-queue.d.ts.map