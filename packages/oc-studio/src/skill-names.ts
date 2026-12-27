/** Sanitizing for skill names reported by host events; they reach the GUI and the director. */
export const MAX_LOADED_SKILLS = 24;
export const MAX_SKILL_NAME_CHARS = 80;

export function sanitizeSkillName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, MAX_SKILL_NAME_CHARS).trim();
  return name.length > 0 ? name : undefined;
}

/** Appends a new name in place; returns it, or `undefined` when nothing changed. */
export function appendSkillName(list: string[], value: unknown): string | undefined {
  const name = sanitizeSkillName(value);
  if (!name || list.length >= MAX_LOADED_SKILLS || list.includes(name)) return undefined;
  list.push(name);
  return name;
}

export function normalizeSkillNames(values: unknown): string[] {
  const names: string[] = [];
  if (Array.isArray(values)) for (const value of values) appendSkillName(names, value);
  return names;
}
