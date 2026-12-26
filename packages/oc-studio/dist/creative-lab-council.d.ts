import type { CreativeLabDecision } from "./rpc-creative-lab.js";
export interface Council {
    id: string;
    projectId?: string;
    startedAt: string;
    /** Time of the latest seat assignment, used when its rows are gone. */
    assignedAt: number;
    critiqued: boolean;
    decision?: CreativeLabDecision;
}
/** Councils of a session, oldest first. */
export declare function getCouncils(effortState: object, sessionID: string): Council[];
export declare function rememberCouncilDecision(effortState: object, sessionID: string, councilId: string, decision: CreativeLabDecision): void;
/** Returns the council a new seat belongs to. Synchronous, so parallel seats share it. */
export declare function assignCouncil(effortState: object, sessionID: string, seat: {
    round: "ideation" | "critique";
}, modelRef: string | undefined, prompt: string, now?: number): string;
//# sourceMappingURL=creative-lab-council.d.ts.map