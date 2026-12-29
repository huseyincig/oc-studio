import type { ProjectTarget } from "./cleanup-types.js";
import type { Walked } from "./cleanup-walk.js";
export declare const normalizeEvidencePath: (path: string) => string;
export interface Evidence {
    paths: Set<string>;
    files: Set<string>;
    problem?: string;
}
/** Workspace-relative form of an absolute path; drive letters and case fold where the platform does. */
export declare function workspaceRelative(entry: string, workspaceRoot: string, platform?: NodeJS.Platform): string | undefined;
export declare function collectEvidence(project: ProjectTarget, inProject: Walked[]): Evidence;
//# sourceMappingURL=cleanup-evidence.d.ts.map