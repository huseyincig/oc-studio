/** Strict containment and safe filesystem primitives used only by cleanup. */
import { constants, copyFileSync, linkSync, lstatSync, mkdirSync, realpathSync, unlinkSync } from "node:fs";
import type { BigIntStats } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, parse } from "node:path";
import { parseProjectId } from "../asset-priority.js";
import { isCanonicalPathInside, realpathOrUndefined } from "../path-containment.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import { hashFileAsync } from "./cleanup-hash.js";
import { CleanupRefusal } from "./cleanup-types.js";
import type { ProjectTarget } from "./cleanup-types.js";

export interface CleanupHost {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isSafeName(name: string): boolean {
  return name !== "" && !/[\\/\p{Cc}]/u.test(name) && !/^[\s.]|[\s.]$/.test(name);
}

/** `isSafeName` for files inside a scratch folder, where tools write dotfiles. `.` and `..` end in a dot. */
export function isScratchName(name: string): boolean {
  return name !== "" && !/[\\/\p{Cc}]/u.test(name) && !/^\s|[\s.]$/.test(name);
}

/** A stem, then `.bak` ending the name or followed by a suffix separator, so `x.baked.json` is not one. */
const BACKUP_NAME = /^[^/]+\.bak(?:$|[._~0-9-])/i;

/** A project-relative backup directly inside the root `.hyperframes` folder or one under `sources`. */
export function isBackupPath(path: string): boolean {
  const parts = path.split("/");
  return parts.at(-2) === ".hyperframes" && (parts.length === 2 || parts[0] === "sources")
    && BACKUP_NAME.test(parts.at(-1)!) && parts.every(isScratchName);
}

export function lstatBig(path: string): BigIntStats | undefined {
  try {
    return lstatSync(path, { bigint: true });
  } catch {
    return undefined;
  }
}

/** Refuses roots too broad or too sensitive to clean inside. */
export function assertCleanupWorkspace(root: string, host: CleanupHost = {}): void {
  const env = host.env ?? process.env;
  const home = host.homeDir ?? homedir();
  const canonical = (path: string): string => realpathOrUndefined(path) ?? path;
  const contains = (parent: string, child: string): boolean => isCanonicalPathInside(canonical(parent), child);
  if (root === parse(root).root) throw new CleanupRefusal("the workspace is a filesystem root.");
  if (isCanonicalPathInside(root, canonical(home))) throw new CleanupRefusal("the workspace is or holds the home folder.");
  const bases = [join(home, ".config"), env.XDG_CONFIG_HOME?.trim(), env.APPDATA?.trim()].filter(Boolean) as string[];
  for (const base of bases) {
    const config = join(base, "opencode");
    if (contains(config, root) || isCanonicalPathInside(root, canonical(base))) {
      throw new CleanupRefusal("the workspace is a global configuration folder.");
    }
  }
}

/** The session's own directory, canonical. There is deliberately no fallback. */
export async function resolveStrictCleanupWorkspaceRoot(
  ctx: SessionWorkspaceContextLike,
  sessionID: string | undefined,
  host: CleanupHost = {},
): Promise<string> {
  const id = sessionID?.trim();
  if (!id || typeof ctx.session?.get !== "function") throw new CleanupRefusal("no readable session.");
  let raw: unknown;
  try {
    raw = await ctx.session.get({ sessionID: id });
  } catch {
    throw new CleanupRefusal("the host could not read this session.");
  }
  const info = isRecord(raw) && isRecord(raw.data) ? raw.data : raw;
  const location = isRecord(info) && isRecord(info.location) ? info.location : undefined;
  const directory = location?.directory ?? (isRecord(info) ? info.directory : undefined);
  if (typeof directory !== "string" || !isAbsolute(directory)) throw new CleanupRefusal("the session has no workspace folder.");
  const real = realpathOrUndefined(directory);
  if (!real) throw new CleanupRefusal("the workspace folder does not exist.");
  assertCleanupWorkspace(real, host);
  return real;
}

/** `base/...parts` when every part is a real directory, never a link or junction. */
export function realDirectory(base: string, parts: readonly string[]): string | undefined {
  let current = base;
  for (const part of parts) {
    current = join(current, part);
    if (!lstatBig(current)?.isDirectory()) return undefined;
  }
  return current;
}

/** `created` collects the folders this call made, shallowest first. */
export function ensureDirChain(base: string, parts: readonly string[], created?: string[]): string {
  let current = base;
  for (const part of parts) {
    current = join(current, part);
    if (!lstatBig(current)) {
      try {
        mkdirSync(current);
        created?.push(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    if (!lstatBig(current)?.isDirectory()) throw new CleanupRefusal(`"${part}" is not a real folder.`);
  }
  return current;
}

export function resolveProjectTarget(workspaceRoot: string, projectId: string): ProjectTarget {
  const location = typeof projectId === "string" ? parseProjectId(projectId) : undefined;
  if (!location) throw new CleanupRefusal("projectId must be <slug> or <client>:<slug>.");
  const parts = location.projectRoot.split("/");
  const directory = parts.every(isSafeName) ? realDirectory(workspaceRoot, parts) : undefined;
  // A link anywhere on the way would resolve somewhere else, such as another client's project.
  if (!directory || realpathOrUndefined(directory) !== directory) {
    throw new CleanupRefusal(`"${location.projectRoot}" is not a real project folder of this workspace.`);
  }
  const stat = lstatBig(directory)!;
  return {
    projectId, relative: location.projectRoot, root: directory, workspaceRoot,
    dev: String(stat.dev), ino: String(stat.ino),
  };
}

/**
 * Read-only `resolveProjectTarget` that also accepts a project not created yet: what exists on the way must be
 * real folders. A missing project has empty `dev` and `ino` until it is created.
 */
export function planProjectTarget(workspaceRoot: string, projectId: string): ProjectTarget {
  const location = parseProjectId(projectId);
  const parts = location?.projectRoot.split("/");
  if (!location || !parts?.every(isSafeName)) return resolveProjectTarget(workspaceRoot, projectId);
  let current = workspaceRoot;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stat = lstatBig(current);
    if (!stat) {
      return {
        projectId, relative: location.projectRoot, root: join(current, ...parts.slice(index + 1)), workspaceRoot,
        dev: "", ino: "",
      };
    }
    if (!stat.isDirectory() || realpathOrUndefined(current) !== current) break;
  }
  return resolveProjectTarget(workspaceRoot, projectId);
}

/** Synchronous: the project and every folder down to `parts` are still real and unmoved. */
export function chainIntact(project: ProjectTarget, parts: readonly string[]): boolean {
  const stat = lstatBig(project.root);
  return !!stat?.isDirectory() && String(stat.dev) === project.dev && String(stat.ino) === project.ino
    && realpathOrUndefined(project.root) === project.root && realDirectory(project.root, parts) !== undefined;
}

export type RestoreOutcome = "restored" | "conflict" | "mismatch" | "unsafe";

/**
 * Moves `source` to `target` without ever overwriting an existing target. The first filesystem
 * mutation runs before any await, so a caller's synchronous checks still hold for it.
 */
export async function exclusiveRestore(
  source: string,
  target: string,
  sha256: string,
  intact: () => boolean,
): Promise<RestoreOutcome> {
  const inode = lstatBig(source)?.ino;
  const exists = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "EEXIST";
  try {
    linkSync(source, target);
  } catch (error) {
    if (exists(error)) return "conflict";
    try {
      copyFileSync(source, target, constants.COPYFILE_EXCL);
    } catch (copyError) {
      if (exists(copyError)) return "conflict";
      throw copyError;
    }
  }
  if (!intact()) return "unsafe";
  const actual = await hashFileAsync(target);
  if (!intact() || inode === undefined || lstatBig(source)?.ino !== inode) return "unsafe";
  if (actual !== sha256) {
    unlinkSync(target);
    return "mismatch";
  }
  unlinkSync(source);
  return "restored";
}

export function isInside(root: string, path: string): boolean {
  try {
    return isCanonicalPathInside(root, realpathSync(path));
  } catch {
    return false;
  }
}
