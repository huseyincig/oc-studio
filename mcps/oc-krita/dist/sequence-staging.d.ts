export interface StagedSequence {
    /** Directory the producer must write into. */
    stage: string;
    /** File names currently staged. */
    names(): string[];
    /** Rewrite staged absolute/workspace-relative paths inside a producer result to their final location. */
    relocate<T>(value: T): T;
    /** Vet every target first, then move; nothing is published if any target is refused. */
    publish(resolveTarget: (finalPath: string) => string, overwrite: boolean): void;
}
export declare function assertDistinctTargets(paths: string[]): void;
export declare function withStagedSequence<T>(workspaceRoot: string, directory: string, produce: (staged: StagedSequence) => Promise<T>): Promise<T>;
//# sourceMappingURL=sequence-staging.d.ts.map