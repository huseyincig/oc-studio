import type { CreativeLabMeeting } from "./rpc-creative-lab.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";
import type { WorkerDetail } from "./worker-activity.js";
/** Reads decision documents into the session's councils, so headless runs need no `getState` poll. */
export declare function refreshCouncilDecisions(ctx: SessionWorkspaceContextLike, effortState: object, sessionID: string): Promise<void>;
export declare function buildCreativeLabMeetings(input: {
    root: string;
    projects: ReadonlyArray<{
        id: string;
        path?: string;
    }>;
    projectSlug?: string;
    effortState: object;
    sessionID: string;
    workers: readonly WorkerDetail[];
}): CreativeLabMeeting[];
//# sourceMappingURL=creative-lab-meetings.d.ts.map