/** Which skills a delegation asks the child to load first. */
import type { OcStudioConfig } from "./config.js";
import { DEFAULT_ROLES } from "./default-roles.js";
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
