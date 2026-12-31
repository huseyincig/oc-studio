export declare function referencesOf(state: object, sessionID: string): string[];
export declare function recordReferences(state: object, sessionID: string, paths: string[]): void;
export declare function clearReferences(state: object, sessionID: string): void;
export interface PreparedReferences {
    /** For Brand Guardian, the tracked references its assignment leaves out. */
    note: string;
    /** For a producer, records its references once the call is accepted; returns the undo. */
    record?: () => () => void;
}
export declare function prepareReferences(host: {
    ctx: object;
    effortState: object;
}, sessionID: string, agent: string, input: Record<string, unknown>): Promise<PreparedReferences>;
//# sourceMappingURL=delegation-references.d.ts.map