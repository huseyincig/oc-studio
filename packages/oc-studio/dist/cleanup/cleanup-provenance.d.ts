import type { StorageLike } from "../effort-state.js";
import type { ProjectRecord } from "./cleanup-types.js";
export type ProvenanceRead = {
    status: "ok";
    record: ProjectRecord;
} | {
    status: "missing";
} | {
    status: "corrupt";
};
export declare const cleanupStorageKey: (canonicalRoot: string) => string;
export declare function createProvenanceStore(storage: StorageLike): {
    read: (canonicalRoot: string) => Promise<ProvenanceRead>;
    /** Atomic read, change and write within this process; a corrupt record is never replaced. */
    update(canonicalRoot: string, change: (record: ProjectRecord) => void): Promise<void>;
    bindChild(childSessionId: string, canonicalRoot: string): Promise<void>;
    childProject(childSessionId: string): Promise<string | undefined>;
};
export type ProvenanceStore = ReturnType<typeof createProvenanceStore>;
//# sourceMappingURL=cleanup-provenance.d.ts.map