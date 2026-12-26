/** Bundled local MCP servers: path resolution and in-memory host registration. */
import { existsSync as fsExistsSync } from "node:fs";
import { isWindowsRootedPath, pathApiFor } from "./doctor/doctor-path.js";

export const OPENCODE_MCP_SERVERS = ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"] as const;
export type OpenCodeMcpServerName = (typeof OPENCODE_MCP_SERVERS)[number];

/** Resolves the workspace repo root from the installed package root. */
export function repoRootOf(packageRoot: string, platform: NodeJS.Platform = process.platform): string {
  return pathApiFor(platform, packageRoot).resolve(packageRoot, "..", "..");
}

function safeExists(existsSync: (candidatePath: string) => boolean, candidatePath: string): boolean {
  try {
    return existsSync(candidatePath);
  } catch {
    return false;
  }
}

/**
 * True only for `<repoRoot>/packages/oc-studio` next to `<repoRoot>/mcps`. An npm
 * install under `node_modules` never counts, even beside an unrelated `mcps` folder.
 */
export function isMonorepoCheckout(
  packageRoot: string,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const api = pathApiFor(platform, packageRoot);
  const resolved = api.resolve(packageRoot);
  const fold = (value: string): string =>
    platform === "win32" || isWindowsRootedPath(packageRoot) ? value.toLowerCase() : value;
  if (resolved.split(/[\\/]/).some((segment) => fold(segment) === "node_modules")) return false;
  if (fold(api.basename(resolved)) !== "oc-studio") return false;
  if (fold(api.basename(api.dirname(resolved))) !== "packages") return false;
  return safeExists(existsSync, api.resolve(repoRootOf(resolved, platform), "mcps"));
}

/**
 * Resolves the MCP servers root for both layouts:
 * git monorepo checkout (`<repoRoot>/mcps`) and single-package npm install
 * (`<packageRoot>/mcps` bundled by `scripts/bundle-mcps.mjs`).
 */
export function mcpsRootOf(
  packageRoot: string,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
  platform: NodeJS.Platform = process.platform,
): string {
  const api = pathApiFor(platform, packageRoot);
  const repoMcps = api.resolve(repoRootOf(packageRoot, platform), "mcps");
  if (isMonorepoCheckout(packageRoot, existsSync, platform)) return repoMcps;
  const packageMcps = api.resolve(packageRoot, "mcps");
  if (safeExists(existsSync, packageMcps)) return packageMcps;
  // Nothing on disk yet: the path layout alone decides which root to report.
  return isMonorepoCheckout(packageRoot, () => true, platform) ? repoMcps : packageMcps;
}

/** Returns the forward-slash normalized default MCP entry script for a server. */
export function defaultMcpCommand(
  packageRoot: string,
  server: OpenCodeMcpServerName,
  platform: NodeJS.Platform = process.platform,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
): string {
  return pathApiFor(platform, packageRoot)
    .resolve(mcpsRootOf(packageRoot, existsSync, platform), server, "dist", "index.js")
    .replace(/\\/g, "/");
}

/** Lists bundled MCP skill directories that exist on disk, normalized to forward slashes. */
export function existingMcpSkillDirs(
  packageRoot: string,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const api = pathApiFor(platform, packageRoot);
  const mcpsRoot = mcpsRootOf(packageRoot, existsSync, platform);
  const dirs: string[] = [];
  for (const server of OPENCODE_MCP_SERVERS) {
    const dir = api.resolve(mcpsRoot, server, "skills").replace(/\\/g, "/");
    if (safeExists(existsSync, dir)) dirs.push(dir);
  }
  return dirs;
}

/** The bundled server named by an absolute path inside an npm-installed oc-studio. */
export function npmManagedServerOf(
  value: string,
  leaf: "dist/index.js" | "skills",
): OpenCodeMcpServerName | undefined {
  if (!/^(?:[\\/]|[A-Za-z]:[\\/])/.test(value)) return undefined;
  const normalized = value.replace(/\\/g, "/").replace(/\/+$/, "");
  const match = normalized.match(/\/node_modules\/oc-studio\/mcps\/([^/]+)\/(dist\/index\.js|skills)$/i);
  if (match?.[2] !== leaf) return undefined;
  return OPENCODE_MCP_SERVERS.find((server) => server === match[1]);
}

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
export function registerBundledMcps(
  editor: McpEditorLike,
  packageRoot: string,
  options: { platform?: NodeJS.Platform; existsSync?: (candidatePath: string) => boolean } = {},
): void {
  const platform = options.platform ?? process.platform;
  const exists = options.existsSync ?? fsExistsSync;
  for (const server of OPENCODE_MCP_SERVERS) {
    const current = defaultMcpCommand(packageRoot, server, platform, exists);
    if (!safeExists(exists, current)) continue;
    const existing = editor.get(server);
    if (!existing) {
      editor.set(server, { type: "local", command: ["node", current], protocol: "legacy" });
      continue;
    }
    const [executable, entrypoint, ...rest] = existing.command ?? [];
    if (existing.type !== "local" || !executable || !entrypoint || entrypoint === current) continue;
    if (!/(?:^|[\\/])node(?:\.exe)?$/i.test(executable) || npmManagedServerOf(entrypoint, "dist/index.js") !== server) continue;
    editor.update(server, (config) => {
      config.command = [executable, current, ...rest];
    });
  }
}
