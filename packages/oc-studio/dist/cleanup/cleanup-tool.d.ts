/** Native `oc_cleanup` tool: fail-closed and for the root Director session only. */
import type { OcStudioConfig } from "../config.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import type { CleanupEngine } from "./cleanup-engine.js";
import type { CleanupHost } from "./cleanup-paths.js";
export interface CleanupToolEditorLike {
    add(tool: {
        name: string;
        description: string;
        input: unknown;
        options?: {
            codemode?: boolean;
        };
        execute: (input: unknown, context?: CleanupCallContext) => Promise<unknown>;
    }): void;
}
export interface CleanupCallContext {
    sessionID?: string;
    agent?: string;
    codemode?: boolean;
}
export interface CleanupToolOptions {
    ctx: SessionWorkspaceContextLike;
    getConfig: () => OcStudioConfig;
    engine: CleanupEngine;
    host?: CleanupHost;
}
export declare function registerCleanupTool(editor: CleanupToolEditorLike, options: CleanupToolOptions): void;
//# sourceMappingURL=cleanup-tool.d.ts.map