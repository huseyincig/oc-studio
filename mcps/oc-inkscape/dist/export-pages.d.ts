export declare function pageFileNames(pattern: string | undefined, count: number): string[];
/**
 * Render every target into a staging directory beside it, then move them into place together.
 * A failure leaves the targets as they were. All targets must share one directory.
 */
export declare function publishStaged<T>(targets: string[], render: (index: number, stagedPath: string) => Promise<T>, beforePublish: () => void, overwrite: boolean): Promise<T[]>;
//# sourceMappingURL=export-pages.d.ts.map