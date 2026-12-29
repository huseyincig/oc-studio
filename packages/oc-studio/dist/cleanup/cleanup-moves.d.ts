import type { ProvenanceStore } from "./cleanup-provenance.js";
import type { CleanupCandidate, ProjectTarget, QuarantineEntry, ScratchRoot } from "./cleanup-types.js";
export type MoveOutcome = {
    done: true;
    bytes: number;
} | {
    done: false;
    reason: string;
    anomaly?: boolean;
};
export declare function removeEmptyDir(path: string): void;
export declare const quarantinePath: (project: ProjectTarget, id: string, name: string) => string;
export declare function changeRoot(store: ProvenanceStore, project: ProjectTarget, callId: string, change: (root: ScratchRoot) => void): Promise<void>;
export declare function quarantineFile(store: ProvenanceStore, project: ProjectTarget, candidate: CleanupCandidate): Promise<MoveOutcome>;
export declare function restoreEntry(store: ProvenanceStore, project: ProjectTarget, root: ScratchRoot, entry: QuarantineEntry, 
/** False when cleanup takes back its own move; only a requested restore protects the file later. */
explicit?: boolean): Promise<MoveOutcome>;
export declare function purgeEntry(store: ProvenanceStore, project: ProjectTarget, root: ScratchRoot, entry: QuarantineEntry): Promise<MoveOutcome>;
//# sourceMappingURL=cleanup-moves.d.ts.map