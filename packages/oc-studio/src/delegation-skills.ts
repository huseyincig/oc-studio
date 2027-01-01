/** Which skills a delegation asks the child to load first, and which references they carry. */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { OcStudioConfig } from "./config.js";
import { DEFAULT_ROLES } from "./default-roles.js";
import { loadAllBundledSkills } from "./skills.js";
import { canonicalSkillId } from "./studio-allowlist.js";

const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
const MAX_SKILL_NAME = 128;

/** The one discipline skill implied for each built-in studio role. */
const CORE_SKILLS: Readonly<Record<string, string>> = {
  "brand-strategist": "oc-brand-strategy-research",
  copywriter: "oc-advertising-copywriting",
  "art-director": "oc-art-direction-design",
  "motion-designer": "oc-motion-video-production",
  "brand-guardian": "oc-brand-guardian-qa",
};

/** Guides another skill owns that a skill also needs; listed only when the file exists. */
const SHARED_SKILL_REFERENCES: Readonly<Record<string, ReadonlyArray<{ skillId: string; file: string }>>> = {
  "oc-motion-video-production": [{ skillId: "oc-art-direction-design", file: "real-visual-sourcing.md" }],
};

/** Names are interpolated into the child prompt, so anything but a plain skill id is rejected. */
export function readTaskSkills(value: unknown, maxSkills: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > maxSkills) {
    throw new Error(`skills must be an array of at most ${maxSkills} skill names.`);
  }
  return value.map((entry: unknown, index) => {
    const name = typeof entry === "string" ? entry.trim() : "";
    if (name.length > MAX_SKILL_NAME || !SKILL_NAME.test(name)) {
      throw new Error(
        `Invalid skill name at skills[${index}]: use at most ${MAX_SKILL_NAME} letters, digits, ".", "_" or "-", optionally ":"-namespaced; each part starts with a letter or digit.`,
      );
    }
    return name;
  });
}

/** The role's core skill, unless the user removed it from the role's `defaultSkills`. */
function coreSkillOf(config: OcStudioConfig | undefined, agent: string): string | undefined {
  if (!Object.hasOwn(CORE_SKILLS, agent)) return undefined;
  const core = CORE_SKILLS[agent]!;
  const kept = config?.roles?.[agent]?.defaultSkills ?? DEFAULT_ROLES[agent]?.defaultSkills ?? [];
  return kept.some((id) => canonicalSkillId(id) === core) ? core : undefined;
}

interface SkillReferences {
  id: string;
  /** Absolute, so the specialist can `read` them from any workspace. */
  paths: string[];
}

/** Package contents do not change while loaded, so each package root is scanned once. */
const referenceCache = new Map<string, Map<string, SkillReferences>>();

function markdownFiles(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function referencesBySkill(packageRoot: string): Map<string, SkillReferences> {
  let cached = referenceCache.get(packageRoot);
  if (cached) return cached;
  cached = new Map();
  const skills = loadAllBundledSkills(packageRoot);
  const referencePath = (skillPath: string, file: string): string =>
    join(dirname(skillPath), "references", file).replace(/\\/g, "/");
  for (const skill of skills) {
    const id = canonicalSkillId(skill.id);
    const paths = markdownFiles(join(dirname(skill.path), "references")).map((file) => referencePath(skill.path, file));
    for (const shared of SHARED_SKILL_REFERENCES[id] ?? []) {
      const owner = skills.find((entry) => canonicalSkillId(entry.id) === shared.skillId);
      const path = owner && referencePath(owner.path, shared.file);
      if (path && existsSync(path)) paths.push(path);
    }
    if (paths.length > 0) cached.set(id, { id: skill.id, paths });
  }
  referenceCache.set(packageRoot, cached);
  return cached;
}

/** Whole filename only: `craft.md` is not named by `graphic-craft.md`. */
function namesFile(text: string, path: string): boolean {
  const file = path.slice(path.lastIndexOf("/") + 1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_-])${file}(?![A-Za-z0-9_-])`).test(text);
}

/** The `[Skill references]` prompt prefix for the bundled core and explicit skills, or "". */
export function taskReferenceLine(request: {
  config?: OcStudioConfig | undefined;
  agent: string;
  explicitSkills: readonly string[];
  packageRoot: string;
  existingPrompt?: string;
}): string {
  const { config, agent, explicitSkills, packageRoot, existingPrompt = "" } = request;
  const core = coreSkillOf(config, agent);
  const inventory = referencesBySkill(packageRoot);
  const groups: string[] = [];
  const listed = new Set<string>();
  for (const id of new Set((core ? [core, ...explicitSkills] : explicitSkills).map(canonicalSkillId))) {
    const skill = inventory.get(id);
    const paths = skill?.paths.filter((path) => !listed.has(path) && !namesFile(existingPrompt, path)) ?? [];
    for (const path of paths) listed.add(path);
    if (paths.length > 0) groups.push(`${skill!.id}: ${paths.join(", ")}`);
  }
  if (groups.length === 0) return "";
  return (
    "[Skill references] Available guides for your active skills (read only what fits this brief; skip guides " +
    `that do not apply): ${groups.join("; ")}\n\n`
  );
}

/**
 * The `[Task skills]` prompt prefix, or "" when there is nothing to load.
 * `loaded` is what a running or reused child already has; undefined means unknown.
 */
export function taskSkillLine(request: {
  config: OcStudioConfig | undefined;
  agent: string;
  explicit: readonly string[];
  session: "fresh" | "reuse" | "steer";
  loaded?: readonly string[] | undefined;
}): string {
  const { config, agent, explicit, session, loaded } = request;
  const core = session === "steer" ? undefined : coreSkillOf(config, agent);
  // A reused child with unknown skills got its core skill when it started; repeating it would churn its context.
  const had = loaded ?? (session === "reuse" && core ? [core] : []);
  const skip = new Set(session === "fresh" ? [] : had.map(canonicalSkillId));
  const names: string[] = [];
  for (const name of core ? [core, ...explicit] : explicit) {
    const id = canonicalSkillId(name);
    if (skip.has(id)) continue;
    skip.add(id);
    names.push(name);
  }
  return names.length > 0 ? `[Task skills] Call the skill tool first for: ${names.join(", ")}.\n\n` : "";
}
