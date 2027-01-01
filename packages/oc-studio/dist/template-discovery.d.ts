/** Line breaks and invisible or bidi characters that would let a path pose as other text. */
export declare const UNSAFE_PATH: RegExp;
export declare const MAX_TEMPLATES_PER_GROUP = 24;
export interface TemplateRequest {
    workspaceDir: string;
    /** Already resolved; omitted when none is configured. */
    sharedLibraryDir?: string | undefined;
    packageRoot: string;
}
export interface TemplateGroup {
    source: "workspace" | "shared" | "bundled";
    /** Absolute directory the shared and bundled `files` are relative to. */
    base: string;
    /** Workspace files are workspace-relative; the others are relative to `base`. */
    files: string[];
    omitted: number;
}
export declare function discoverTemplates(request: TemplateRequest): TemplateGroup[];
/** The `[Studio templates]` system line, or "" when nothing was found. */
export declare function templateHintLine(request: TemplateRequest): string;
//# sourceMappingURL=template-discovery.d.ts.map