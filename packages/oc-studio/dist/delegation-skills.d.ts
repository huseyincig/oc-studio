/** Which skills a delegation asks the child to load first. */
import type { OcStudioConfig } from "./config.js";
/** Names are interpolated into the child prompt, so anything but a plain skill id is rejected. */
export declare function readTaskSkills(value: unknown, maxSkills: number): string[];
/**
 * The `[Task skills]` prompt prefix, or "" when there is nothing to load.
 * `loaded` is what a running or reused child already has; undefined means unknown.
 */
export declare function taskSkillLine(request: {
    config: OcStudioConfig | undefined;
    agent: string;
    explicit: readonly string[];
    session: "fresh" | "reuse" | "steer";
    loaded?: readonly string[] | undefined;
}): string;
//# sourceMappingURL=delegation-skills.d.ts.map