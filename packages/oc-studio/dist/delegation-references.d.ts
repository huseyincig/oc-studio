export declare function referencesOf(state: object, sessionID: string): string[];
export declare function recordReferences(state: object, sessionID: string, paths: string[]): void;
export declare function clearReferences(state: object, sessionID: string): void;
/** Those of `paths` that are still existing input images inside the workspace. */
export declare function usableReferences(root: string, paths: string[]): string[];
/**
 * The references that belong to the work on `paths`: a project's stay in that project,
 * a client's with that client, and the rest are shared.
 */
export declare function referencesInScope(root: string, references: string[], paths: string[]): string[];
export interface PreparedReferences {
    /** For Brand Guardian, the tracked references its assignment leaves out. */
    note: string;
    /** Records the references once the call is accepted; returns the undo. */
    record?: (childSessionID?: string) => () => void;
}
export declare function prepareReferences(host: {
    ctx: object;
    effortState: object;
}, sessionID: string, agent: string, input: Record<string, unknown>): Promise<PreparedReferences>;
//# sourceMappingURL=delegation-references.d.ts.map