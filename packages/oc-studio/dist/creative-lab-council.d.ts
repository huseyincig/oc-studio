import type { CreativeLabDecision } from "./rpc-creative-lab.js";
import type { WorkerDetail } from "./worker-activity.js";
export interface Council {
    id: string;
    projectId?: string;
    startedAt: string;
    /** Time of the latest seat assignment, used when its rows are gone. */
    assignedAt: number;
    critiqued: boolean;
    decision?: CreativeLabDecision;
    /** Content hash of the document `decision` was read from. */
    decisionHash?: string;
    seatIds?: string[];
    /** Compact seat rows, newest first, for when the worker history is gone. */
    seatSnapshots?: WorkerDetail[];
}
export declare function councilStorageKey(sessionID: string): string;
/** Councils of a session, oldest first. */
export declare function getCouncils(effortState: object, sessionID: string): Council[];
/** Stored seat rows of a session, for joining with the live worker history. */
export declare function getCouncilSeatRows(effortState: object, sessionID: string): WorkerDetail[];
/** Loads a session's stored councils once; a failed read is retried by the next call. */
export declare function hydrateCouncils(effortState: object, sessionID: string): Promise<void>;
/** Resolves once the queued writes of a session have finished. */
export declare function flushCouncils(effortState: object, sessionID: string): Promise<void>;
/** Forgets a session in memory; await the result before removing its storage key. */
export declare function clearCouncils(effortState: object, sessionID: string): Promise<void>;
/** Keeps the stored copy of a seat row current. */
export declare function noteSeatRow(effortState: object, sessionID: string, detail: WorkerDetail): void;
export declare function rememberCouncilDecision(effortState: object, sessionID: string, councilId: string, decision: CreativeLabDecision, decisionHash?: string): void;
/** Returns the council a new seat belongs to. Synchronous, so parallel seats share it. */
export declare function assignCouncil(effortState: object, sessionID: string, seat: {
    round: "ideation" | "critique";
}, modelRef: string | undefined, prompt: string, now?: number): string;
//# sourceMappingURL=creative-lab-council.d.ts.map