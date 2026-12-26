import type { MakeMyClipPatchOptions, OpenCodeMcpServerName } from "./doctor-config-patch.js";
import type { DoctorDeps, DoctorItem, DoctorScope } from "./doctor-types.js";
export { isProjectConfigPath, isProjectConfigPathConfined, opencodeConfigCandidates, selectOpenCodeConfigPath, } from "./doctor-opencode-paths.js";
export interface OpenCodeInspectionOptions {
    makeMyClipInstalled?: boolean;
    makeMyClipSkillDir?: string;
    makeMyClip?: MakeMyClipPatchOptions;
    ffmpegPath?: string;
    whisperPath?: string;
    whisperModelPath?: string;
    workspaceDir?: string;
}
export interface OpenCodeConfigFindings {
    files: string[];
    configExists: boolean;
    pluginFound: boolean;
    missingServers: Array<OpenCodeMcpServerName | "makemyclip-editor">;
    disabledServers: string[];
    legacyEnabled: Array<{
        server: string;
        file: string;
    }>;
    legacyTopLevel: Array<{
        server: string;
        file: string;
    }>;
    missingSkills: string[];
    staleManaged: string[];
    /** Static npm-managed entries from 0.1.0, across every in-scope file. */
    legacyManaged: string[];
    errors: string[];
    patchPath: string;
    makeMyClipInstalled: boolean;
    missingMakeMyClip: string[];
    missingMakeMyClipServers: string[];
    missingMakeMyClipSkills: string[];
    makeMyClipEnvIssues: string[];
    ok: boolean;
}
/** Inspects OpenCode V2 config files for plugin, MCP servers, skills, and legacy V1 keys. */
export declare function inspectOpenCodeConfig(deps: DoctorDeps, scope?: DoctorScope, options?: OpenCodeInspectionOptions): OpenCodeConfigFindings;
/** Resolves the parent skills root directory for a discovered `<skill>/SKILL.md` file. */
export declare function makeMyClipSkillRootDir(platform: NodeJS.Platform, skillPath: string): string;
/** Detects installed MakeMyClip plus system FFmpeg/central Whisper paths for opencode-config patching. */
export declare function detectMakeMyClipConfig(deps: DoctorDeps, isProjectConfigOrOptions?: boolean | {
    isProjectConfig?: boolean;
}): Promise<MakeMyClipPatchOptions | undefined>;
/** Builds the `opencode-config` doctor item from config findings. */
export declare function probeOpenCodeConfig(deps: DoctorDeps, scope?: DoctorScope, options?: OpenCodeInspectionOptions): DoctorItem;
//# sourceMappingURL=doctor-opencode-config.d.ts.map