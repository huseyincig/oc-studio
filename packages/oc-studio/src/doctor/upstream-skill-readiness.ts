/** Read-only readiness checks for installed upstream skills, shared by the HyperFrames and MakeMyClip probes. */
import { realpathSync } from "node:fs";
import { win32 } from "node:path";
import { pathApiFor } from "./doctor-path.js";
import { getEnvValue } from "./doctor-proc.js";
import type { DoctorDeps } from "./doctor-types.js";

/** Local craft references agents are told to read; a skill without them is only partly installed. */
const CRITICAL_REFERENCES: Record<string, readonly string[]> = {
  hyperframes: ["look.md", "film.md", "motion.md", "review.md"],
  "media-use": ["grading.md", "media-treatment-recipes.md", "mixing.md"],
  slideshow: ["standalone-harness.md"],
  editor: ["effects.md", "captions.md", "presets.md", "delivery.md"],
};

export interface UpstreamSkillCopy {
  /** Lower-cased skill name. */
  name: string;
  dir: string;
  /** `workspace` copies are hand-managed; installers only refresh `global` ones. */
  scope: "workspace" | "global";
  /** First required file that is absent, unreadable or empty. */
  brokenPath?: string;
}

/** Deduplicated OpenCode/agents skill roots, highest override first. */
export function upstreamSkillRoots(deps: DoctorDeps): string[] {
  const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
  const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
  const appData = deps.platform === "win32" ? getEnvValue(deps.env, "APPDATA")?.trim() : undefined;
  const raw = [
    api.join(deps.workspaceDir, ".opencode", "skills"),
    api.join(deps.homeDir, ".config", "opencode", "skills"),
    ...(xdg ? [api.join(xdg, "opencode", "skills")] : []),
    ...(appData ? [api.join(appData, "opencode", "skills")] : []),
    api.join(deps.homeDir, ".agents", "skills"),
  ];
  const seen = new Set<string>();
  return raw.filter((root) => {
    const key = deps.platform === "win32" || api === win32 ? root.toLowerCase() : root;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isReadableFile(deps: DoctorDeps, candidate: string): boolean {
  try {
    return Boolean(deps.readText(candidate)?.trim());
  } catch {
    return false;
  }
}

function rootKey(deps: DoctorDeps, root: string): string {
  let key = root;
  try { key = realpathSync(root); } catch { /* absent roots simply list nothing */ }
  return deps.platform === "win32" ? key.toLowerCase() : key;
}

function inspectSkill(deps: DoctorDeps, name: string, dir: string, scope: UpstreamSkillCopy["scope"]): UpstreamSkillCopy {
  const api = pathApiFor(deps.platform, dir);
  const required = [
    api.join(dir, "SKILL.md"),
    ...(CRITICAL_REFERENCES[name] ?? []).map((file) => api.join(dir, "references", file)),
  ];
  const brokenPath = required.find((file) => !isReadableFile(deps, file));
  return { name, dir, scope, ...(brokenPath ? { brokenPath } : {}) };
}

/**
 * Inspects every copy of the named skills in every root, so a broken override is never hidden
 * behind a healthy copy elsewhere. Symlinks are followed since nothing is written.
 */
export function scanSkillRoots(
  deps: DoctorDeps,
  names: readonly string[],
  roots: readonly string[] = upstreamSkillRoots(deps),
): UpstreamSkillCopy[] {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const seen = new Set<string>();
  const copies: UpstreamSkillCopy[] = [];
  const [workspaceRoot, ...globalRoots] = upstreamSkillRoots(deps);
  const globalKeys = new Set(globalRoots.map((root) => rootKey(deps, root)));
  for (const root of roots) {
    const key = rootKey(deps, root);
    const scope = root === workspaceRoot && !globalKeys.has(key) ? "workspace" : "global";
    if (seen.has(key)) continue;
    seen.add(key);
    let entries: string[];
    try {
      entries = deps.readDir(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const name = entry.toLowerCase();
      if (wanted.has(name)) copies.push(inspectSkill(deps, name, pathApiFor(deps.platform, root).join(root, entry), scope));
    }
  }
  return copies;
}

/** Picks the copy to report; a reinstall only helps if a global copy is broken or none is usable. */
export function judgeSkillCopies(installed: readonly UpstreamSkillCopy[], bundled: readonly UpstreamSkillCopy[]) {
  const healthy = [...bundled, ...installed].filter((copy) => !copy.brokenPath);
  const brokenGlobal = installed.find((copy) => copy.scope === "global" && copy.brokenPath);
  const broken = brokenGlobal ?? installed.find((copy) => copy.brokenPath) ?? (healthy.length === 0 ? bundled[0] : undefined);
  const fixable = Boolean(brokenGlobal) || !healthy.some((copy) => copy.scope === "global");
  return { healthy, broken, fixable };
}

export function brokenSkillSummary(brokenPath: string): string {
  return `${brokenPath} is missing, unreadable or empty.`;
}

export const WORKSPACE_OVERRIDE_NOTE =
  "Installers refresh global copies only; repair or remove a broken workspace .opencode/skills copy by hand.";
