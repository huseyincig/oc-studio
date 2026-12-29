import type { CommandEditorLike } from "./commands.js";
/** Summary of one campaign project folder under `projects/<id>/`. */
export interface WorkspaceProjectSummary {
    id: string;
    /** Workspace-relative path using forward slashes, e.g. `projects/2026-01-01-launch`. */
    path: string;
    hasBrief: boolean;
    assetCount: number;
    modifiedAt?: string;
}
export interface InitClientWorkspaceOptions {
    clientName?: string;
    language?: string;
}
export interface InitClientWorkspaceResult {
    workspaceRoot: string;
    created: string[];
    skipped: string[];
}
/**
 * Lists campaign folders under `projects/` and `<channel>/projects/`, counting
 * recognized assets and detecting `brief.md`. Symlinks, dot entries, and
 * {@link SKIP_DIRS} are ignored; results are sorted newest-first. At most
 * {@link MAX_PROJECTS} campaigns are listed, and once the shared scan budget is
 * spent the older ones report no assets.
 */
export declare function listWorkspaceProjects(workspaceDir: string): WorkspaceProjectSummary[];
/** Expands `~`, trims, and resolves a configured shared library directory. */
export declare function resolveSharedLibraryDir(rawDir?: string, homeDir?: string): string | undefined;
/**
 * Non-destructively initializes brand folders, asset subfolders, a projects
 * folder, and starter brand memory files inside the workspace. Existing files
 * and folders are reported in `skipped` and never overwritten.
 */
export declare function initClientWorkspace(workspaceDir: string, options?: InitClientWorkspaceOptions): InitClientWorkspaceResult;
/** Turkish-aware ASCII folder slug; returns `""` when nothing usable remains. */
export declare function slugifyClientName(name: string): string;
export interface CreateClientSubfolderResult extends InitClientWorkspaceResult {
    targetDir: string;
    relativeDir: string;
    slug: string;
    alreadyRoot?: boolean;
}
/**
 * Creates `<workspace>/<slug>` and initializes it as a client workspace.
 * `created` and `skipped` are relative to `targetDir`. A workspace that is
 * already this client's initialized root is filled in place.
 */
export declare function createClientSubfolderWorkspace(workspaceDir: string, clientName: string, options?: {
    language?: string;
}): CreateClientSubfolderResult;
export declare const OC_INIT_COMMAND_NAME = "oc-init";
export declare const OC_INIT_COMMAND_DESCRIPTION = "Initialize the current workspace with brand, assets, and projects folders. Example: /oc-init Yuvana";
export declare const OC_CLIENT_COMMAND_NAME = "oc-client";
export declare const OC_CLIENT_COMMAND_DESCRIPTION = "Create a new client folder with brand, assets, and projects inside the workspace. Example: /oc-client Yuvana";
export interface ClientWorkspaceCommandSessionLike {
    get?(input: {
        sessionID: string;
    }): Promise<unknown> | unknown;
    synthetic?(input: {
        sessionID: string;
        text: string;
        description?: string;
        resume?: boolean;
    }): Promise<unknown> | unknown;
    prompt?(input: {
        sessionID: string;
        text: string;
    }): Promise<unknown> | unknown;
}
export interface ClientWorkspaceCommandContextLike {
    session?: ClientWorkspaceCommandSessionLike;
    location?: {
        directory?: string;
    };
}
export interface RegisterClientWorkspaceCommandsOptions {
    ctx: ClientWorkspaceCommandContextLike;
    workspaceDir: string;
    language?: string;
}
/** Builds the visible confirmation turn injected after `/oc-init`. */
export declare function buildInitCommandText(result: InitClientWorkspaceResult): string;
/** Builds the visible confirmation turn injected after `/oc-client`. */
export declare function buildClientSubfolderCommandText(result: CreateClientSubfolderResult): string;
/** Injects a visible turn through `synthetic()`, falling back to `prompt()`. */
export declare function injectCommandTurn(ctx: ClientWorkspaceCommandContextLike, sessionID: string, text: string, description: string): Promise<void>;
/** Registers `/oc-init` and `/oc-client` against the session workspace. */
export declare function registerClientWorkspaceCommands(editor: CommandEditorLike, options: RegisterClientWorkspaceCommandsOptions): string[];
//# sourceMappingURL=client-workspace.d.ts.map