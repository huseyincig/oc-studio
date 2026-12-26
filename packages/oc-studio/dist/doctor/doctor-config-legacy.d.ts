export interface LegacyEntry {
    path: string[];
    /** Set for a skill string inside the array at `path`; otherwise the property at `path` is the entry. */
    value?: string;
    label: string;
}
export declare function findLegacyEntries(data: unknown): LegacyEntry[];
export declare function removeLegacyEntries(input: string): {
    content: string;
    removed: string[];
};
//# sourceMappingURL=doctor-config-legacy.d.ts.map