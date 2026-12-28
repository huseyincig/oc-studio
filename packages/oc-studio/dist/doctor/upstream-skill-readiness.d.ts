import type { DoctorDeps } from "./doctor-types.js";
export interface UpstreamSkillCopy {
    /** Lower-cased skill name. */
    name: string;
    dir: string;
    /** `workspace` copies are hand-managed; installers only refresh `global` ones. */
    scope: "workspace" | "global";
    /** First required file that is absent, unreadable or empty. */
    brokenPath?: string;
}
/** Deduplicated OpenCode/agents skill roots, highest override first. */
export declare function upstreamSkillRoots(deps: DoctorDeps): string[];
/**
 * Inspects every copy of the named skills in every root, so a broken override is never hidden
 * behind a healthy copy elsewhere. Symlinks are followed since nothing is written.
 */
export declare function scanSkillRoots(deps: DoctorDeps, names: readonly string[], roots?: readonly string[]): UpstreamSkillCopy[];
/** Picks the copy to report; a reinstall only helps if a global copy is broken or none is usable. */
export declare function judgeSkillCopies(installed: readonly UpstreamSkillCopy[], bundled: readonly UpstreamSkillCopy[]): {
    healthy: UpstreamSkillCopy[];
    broken: UpstreamSkillCopy | undefined;
    fixable: boolean;
};
export declare function brokenSkillSummary(brokenPath: string): string;
export declare const WORKSPACE_OVERRIDE_NOTE = "Installers refresh global copies only; repair or remove a broken workspace .opencode/skills copy by hand.";
//# sourceMappingURL=upstream-skill-readiness.d.ts.map