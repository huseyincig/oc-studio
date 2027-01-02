import type { BigIntStats } from "node:fs";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import type { ProjectTarget } from "./cleanup-types.js";
export interface CleanupHost {
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
}
export declare function isSafeName(name: string): boolean;
/** `isSafeName` for files inside a scratch folder, where tools write dotfiles. `.` and `..` end in a dot. */
export declare function isScratchName(name: string): boolean;
/** A project-relative backup directly inside the root `.hyperframes` folder or one under `sources`. */
export declare function isBackupPath(path: string): boolean;
export declare function lstatBig(path: string): BigIntStats | undefined;
/** Refuses roots too broad or too sensitive to clean inside. */
export declare function assertCleanupWorkspace(root: string, host?: CleanupHost): void;
/** The session's own directory, canonical. There is deliberately no fallback. */
export declare function resolveStrictCleanupWorkspaceRoot(ctx: SessionWorkspaceContextLike, sessionID: string | undefined, host?: CleanupHost): Promise<string>;
/** `base/...parts` when every part is a real directory, never a link or junction. */
export declare function realDirectory(base: string, parts: readonly string[]): string | undefined;
/** `created` collects the folders this call made, shallowest first. */
export declare function ensureDirChain(base: string, parts: readonly string[], created?: string[]): string;
export declare function resolveProjectTarget(workspaceRoot: string, projectId: string): ProjectTarget;
/**
 * Read-only `resolveProjectTarget` that also accepts a project not created yet: what exists on the way must be
 * real folders. A missing project has empty `dev` and `ino` until it is created.
 */
export declare function planProjectTarget(workspaceRoot: string, projectId: string): ProjectTarget;
/** Synchronous: the project and every folder down to `parts` are still real and unmoved. */
export declare function chainIntact(project: ProjectTarget, parts: readonly string[]): boolean;
export type RestoreOutcome = "restored" | "conflict" | "mismatch" | "unsafe";
/**
 * Moves `source` to `target` without ever overwriting an existing target. The first filesystem
 * mutation runs before any await, so a caller's synchronous checks still hold for it.
 */
export declare function exclusiveRestore(source: string, target: string, sha256: string, intact: () => boolean): Promise<RestoreOutcome>;
export declare function isInside(root: string, path: string): boolean;
//# sourceMappingURL=cleanup-paths.d.ts.map