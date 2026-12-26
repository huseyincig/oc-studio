import type { SessionWorkspaceContextLike } from "./session-workspace.js";
export declare const OC_CLIENT_INIT_TOOL_NAME = "oc_client_init";
export interface ClientWorkspaceToolEditorLike {
    add(tool: {
        name: string;
        description: string;
        input: Record<string, unknown>;
        output?: Record<string, unknown>;
        options?: Record<string, unknown>;
        execute: (input: unknown, context?: {
            signal?: AbortSignal;
            sessionID?: string;
        }) => Promise<unknown>;
    }): void;
}
export interface RegisterClientWorkspaceToolOptions {
    workspaceDir: string;
    ctx?: SessionWorkspaceContextLike;
}
export declare const OC_CLIENT_INIT_INPUT_SCHEMA: Record<string, unknown>;
export declare const OC_CLIENT_INIT_OUTPUT_SCHEMA: Record<string, unknown>;
/** Registers the `oc_client_init` tool with the OpenCode V2 tool editor. */
export declare function registerClientWorkspaceTool(editor: ClientWorkspaceToolEditorLike, options: RegisterClientWorkspaceToolOptions): string;
//# sourceMappingURL=client-workspace-tool.d.ts.map