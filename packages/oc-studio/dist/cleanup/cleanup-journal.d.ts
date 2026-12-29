import type { ProvenanceStore } from "./cleanup-provenance.js";
import type { ProjectTarget } from "./cleanup-types.js";
/** Returns the anomalies that keep the project read-only. Call while holding the project lock. */
export declare function reconcileJournal(store: ProvenanceStore, project: ProjectTarget): Promise<string[]>;
//# sourceMappingURL=cleanup-journal.d.ts.map