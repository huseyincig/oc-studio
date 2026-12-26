import type { OpenCodeMcpServerName } from "../bundled-mcps.js";
import type { MakeMyClipPatchOptions } from "./doctor-makemyclip-config.js";
export { OPENCODE_MCP_SERVERS, defaultMcpCommand, existingMcpSkillDirs, isMonorepoCheckout, mcpsRootOf, repoRootOf, } from "../bundled-mcps.js";
export type { OpenCodeMcpServerName } from "../bundled-mcps.js";
export { writeFileAtomicSync } from "./atomic-write.js";
export { parseJsonc, stripJsonc } from "./doctor-jsonc.js";
export { isOcStudioPluginReference } from "./doctor-plugin-ref.js";
export type { MakeMyClipPatchOptions } from "./doctor-makemyclip-config.js";
export interface PatchOpenCodeOptions {
    packageRoot: string;
    platform?: NodeJS.Platform;
    existsSync?: (candidatePath: string) => boolean;
    pluginEntry?: string;
    /** False when another in-scope config already registers the plugin. */
    ensurePlugin?: boolean;
    makeMyClip?: MakeMyClipPatchOptions;
}
export interface PatchOpenCodeResult {
    content: string;
    changed: boolean;
    warnings: string[];
}
export interface ApplyOpenCodePatchOptions extends PatchOpenCodeOptions {
    path: string;
    readText?: (candidatePath: string) => string | undefined;
    dryRun?: boolean;
}
/** Returns the repaired command when a managed MCP command points at an outdated root. */
export declare function staleManagedMcpCommand(command: unknown, server: OpenCodeMcpServerName, packageRoot: string, platform?: NodeJS.Platform, existsSync?: (candidatePath: string) => boolean): unknown[] | undefined;
/** Returns the current directory when a managed skill path points at an outdated root. */
export declare function staleManagedSkillDir(entry: string, packageRoot: string, platform?: NodeJS.Platform, existsSync?: (candidatePath: string) => boolean): string | undefined;
/** True when an MCP server entry has a non-empty type plus a usable command or URL. */
export declare function isUsableMcpEntry(entry: unknown, existsSync?: (candidatePath: string) => boolean): boolean;
/**
 * Patches top-level `plugins`, existing oc-studio `mcp.servers` entries, and
 * managed `skills` paths in place, preserving comments, existing keys,
 * user-customized commands, and `disabled: true`.
 */
export declare function patchOpenCodeConfigText(input: string, options: PatchOpenCodeOptions): PatchOpenCodeResult;
/** Reads, patches, and atomically writes an OpenCode config file. */
export declare function applyOpenCodeConfigPatch(options: ApplyOpenCodePatchOptions): PatchOpenCodeResult & {
    path: string;
};
//# sourceMappingURL=doctor-config-patch.d.ts.map