export declare const OPENCODE_MCP_SERVERS: readonly ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"];
export type OpenCodeMcpServerName = (typeof OPENCODE_MCP_SERVERS)[number];
/** Resolves the workspace repo root from the installed package root. */
export declare function repoRootOf(packageRoot: string, platform?: NodeJS.Platform): string;
/**
 * True only for `<repoRoot>/packages/oc-studio` next to `<repoRoot>/mcps`. An npm
 * install under `node_modules` never counts, even beside an unrelated `mcps` folder.
 */
export declare function isMonorepoCheckout(packageRoot: string, existsSync?: (candidatePath: string) => boolean, platform?: NodeJS.Platform): boolean;
/**
 * Resolves the MCP servers root for both layouts:
 * git monorepo checkout (`<repoRoot>/mcps`) and single-package npm install
 * (`<packageRoot>/mcps` bundled by `scripts/bundle-mcps.mjs`).
 */
export declare function mcpsRootOf(packageRoot: string, existsSync?: (candidatePath: string) => boolean, platform?: NodeJS.Platform): string;
/** Returns the forward-slash normalized default MCP entry script for a server. */
export declare function defaultMcpCommand(packageRoot: string, server: OpenCodeMcpServerName, platform?: NodeJS.Platform, existsSync?: (candidatePath: string) => boolean): string;
/** Lists bundled MCP skill directories that exist on disk, normalized to forward slashes. */
export declare function existingMcpSkillDirs(packageRoot: string, existsSync?: (candidatePath: string) => boolean, platform?: NodeJS.Platform): string[];
/** The bundled server named by an absolute path inside an npm-installed oc-studio. */
export declare function npmManagedServerOf(value: string, leaf: "dist/index.js" | "skills"): OpenCodeMcpServerName | undefined;
/** Structural view of one host MCP server config. */
export interface McpServerConfigLike {
    type?: string;
    command?: readonly string[];
    [key: string]: unknown;
}
/** Structural view of the host MCP editor used during transforms. */
export interface McpEditorLike {
    get(name: string): McpServerConfigLike | undefined;
    set(name: string, config: McpServerConfigLike): void;
    update(name: string, update: (config: McpServerConfigLike) => void): void;
}
/**
 * Registers the bundled servers without touching `opencode.json`. An existing
 * entry wins; only a command still pointing into another npm install is repointed.
 */
export declare function registerBundledMcps(editor: McpEditorLike, packageRoot: string, options?: {
    platform?: NodeJS.Platform;
    existsSync?: (candidatePath: string) => boolean;
}): void;
//# sourceMappingURL=bundled-mcps.d.ts.map