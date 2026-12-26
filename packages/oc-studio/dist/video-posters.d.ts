export interface PosterRun {
    ffmpegPath: string;
    signal?: AbortSignal;
    timeoutMs: number;
}
export interface PosterOptions {
    extract?: (absPath: string, run: PosterRun) => Promise<Buffer | undefined>;
    /** Absolute and outside the workspace, like a binary found on PATH. */
    ffmpegPath?: string;
    timeoutMs?: number;
    /** How long one listing waits for posters; the rest appear on a later refresh. */
    budgetMs?: number;
}
/** The video may be fine, so a later listing tries it again. */
export declare class PosterTimeoutError extends Error {
    constructor();
}
/** Seeks to 0.5 s, falling back to the first frame for very short clips. Both share one deadline. */
export declare function extractPoster(absPath: string, run: PosterRun): Promise<Buffer | undefined>;
export declare function attachVideoPosters(workspaceRoot: string, rows: Record<string, unknown>[], signal?: AbortSignal, options?: PosterOptions): Promise<Record<string, unknown>[]>;
//# sourceMappingURL=video-posters.d.ts.map