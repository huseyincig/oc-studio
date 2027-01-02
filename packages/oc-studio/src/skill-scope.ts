/**
 * Runtime skill guard for the studio's own roles: Creative Lab ownership always,
 * the wider scope only when opted in. Other agents are never restricted.
 */
import type { OcStudioConfig } from "./config.js";
import { DEFAULT_ROLES } from "./default-roles.js";
import {
  CREATIVE_LAB_CHAIR_SKILL,
  CREATIVE_LAB_SEAT_SKILLS,
  STUDIO_SKILL_PATTERNS,
  canonicalSkillId,
  matchesStudioPattern,
} from "./studio-allowlist.js";

export interface SkillScopeConfig {
  mode?: "all" | "studio";
  extraAllowed?: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeSkillScope(
  raw: unknown,
  base: SkillScopeConfig | undefined,
  warnings: string[],
  label: string,
): SkillScopeConfig | undefined {
  if (!isRecord(raw)) {
    warnings.push(`Ignoring invalid ${label}.`);
    return base;
  }
  const next: SkillScopeConfig = { ...base };
  if (raw.mode === "all" || raw.mode === "studio") next.mode = raw.mode;
  else if (raw.mode !== undefined) warnings.push(`Ignoring invalid mode in ${label}.`);
  if (Array.isArray(raw.extraAllowed)) {
    next.extraAllowed = raw.extraAllowed.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
  } else if (raw.extraAllowed !== undefined) {
    warnings.push(`Ignoring invalid extraAllowed in ${label}.`);
  }
  return next;
}

/**
 * Every skill id a `skill` call names. The host may resolve any alias, so this
 * is undefined unless at least one is present and all present ones are readable.
 */
export function readSkillIds(input: unknown): string[] | undefined {
  if (!isRecord(input)) return undefined;
  const values = [input.id, input.name, input.skill].filter((value) => value !== undefined);
  const ids = values.map((value) => (typeof value === "string" ? value.trim() : ""));
  return ids.length > 0 && ids.every(Boolean) ? ids : undefined;
}

/** Not configurable: the chair skill is the director's, the round skills are the seats'. */
function assertLabSkillOwnership(
  event: { tool: string; input?: unknown },
  config: OcStudioConfig | undefined,
  agent: string,
): void {
  const directorId = config?.global.directorId?.trim() || "creative-director";
  const roles = config?.roles ?? DEFAULT_ROLES;
  const isStudioRole = (role: string): boolean => role === directorId || Object.hasOwn(roles, role);
  const input = isRecord(event.input) ? event.input : {};
  let role = agent;
  let requested: unknown[] = [];
  if (event.tool === "skill") {
    requested = [input.id, input.name, input.skill];
  } else if (event.tool === "oc_delegate" && typeof input.agent === "string") {
    role = input.agent.trim();
    requested = Array.isArray(input.skills) ? input.skills : [];
  }
  if (!isStudioRole(role)) return;
  for (const value of requested) {
    const id = typeof value === "string" ? value.trim() : "";
    const skill = canonicalSkillId(id);
    if (CREATIVE_LAB_SEAT_SKILLS.includes(skill)) {
      throw new Error(`Skill "${id}" belongs to Creative Lab seats and is not available to ${role}.`);
    }
    if (skill === CREATIVE_LAB_CHAIR_SKILL && role !== directorId) {
      throw new Error(`Skill "${id}" is reserved for the Creative Lab chair (${directorId}), not ${role}.`);
    }
  }
}

/** A namespaced wildcard keeps its namespace; dropping it would widen the match to every namespace. */
function canonicalPattern(pattern: string): string {
  const canonical = canonicalSkillId(pattern);
  return canonical.endsWith("*") && pattern.includes(":") ? pattern.trim().toLowerCase() : canonical;
}

export function assertSkillScope(
  event: { tool: string; input?: unknown },
  config: OcStudioConfig | undefined,
  agent: string | undefined,
): void {
  // Delegation is judged by its target, so an unnamed caller is still checked.
  assertLabSkillOwnership(event, config, agent ?? "");
  const scope = config?.global.skillScope;
  if (!config || scope?.mode !== "studio" || !agent || !Object.hasOwn(config.roles, agent)) return;
  const input = isRecord(event.input) ? event.input : {};
  const assertAllowed = (id: string, role: string): void => {
    const allowed = [
      ...STUDIO_SKILL_PATTERNS,
      ...(config.roles[role]?.defaultSkills ?? []),
      ...(scope.extraAllowed ?? []),
    ].map(canonicalPattern);
    const namespaced = allowed.filter((pattern) => pattern.includes(":"));
    const bare = allowed.filter((pattern) => !pattern.includes(":"));
    if (!matchesStudioPattern(canonicalSkillId(id), bare) && !matchesStudioPattern(id.trim().toLowerCase(), namespaced)) {
      throw new Error(`Skill "${id}" is outside the studio skill scope for ${role} (skillScope.extraAllowed can add it).`);
    }
  };
  if (event.tool === "skill") {
    const ids = readSkillIds(input);
    if (!ids) throw new Error("The studio skill scope cannot read a skill id from this call.");
    for (const id of ids) assertAllowed(id, agent);
    return;
  }
  const target = input.agent;
  if (event.tool !== "oc_delegate" || typeof target !== "string" || !Object.hasOwn(config.roles, target)) return;
  for (const id of Array.isArray(input.skills) ? input.skills : []) {
    if (typeof id === "string" && id.trim()) assertAllowed(id.trim(), target);
  }
}
