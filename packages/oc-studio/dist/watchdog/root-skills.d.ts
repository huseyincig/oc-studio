import type { WatchdogRuntime } from "./types.js";
export declare function trackRootSkillEvent(rt: WatchdogRuntime, sessionID: string, type: string, data: Record<string, unknown>): void;
/** Applies the events held back while the session was not yet known to be a root. */
export declare function replayRootSkillEvents(rt: WatchdogRuntime, sessionID: string): void;
//# sourceMappingURL=root-skills.d.ts.map