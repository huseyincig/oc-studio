/** Skill and MCP server ids the studio uses. A leaf module shared by both isolation layers. */

/** Upstream HyperFrames core skill set (matches HyperFrames `FALLBACK_CORE_SKILLS`). */
export const HYPERFRAMES_CORE_SKILLS = [
  "hyperframes",
  "hyperframes-cli",
  "hyperframes-registry",
  "media-use",
  "slideshow",
  "reverse-any-video",
  "style-sampling",
] as const;

/** Core skills plus optional upstream skills that are expected, never required. */
export const HYPERFRAMES_ALLOWED_SKILLS = [...HYPERFRAMES_CORE_SKILLS, "remotion-to-hyperframes"] as const;

export const CREATIVE_LAB_CHAIR_SKILL = "oc-creative-lab";
export const CREATIVE_LAB_IDEATION_SKILL = "oc-creative-ideation";
export const CREATIVE_LAB_CRITIQUE_SKILL = "oc-creative-critique";
export const CREATIVE_LAB_SEAT_SKILLS: readonly string[] = [CREATIVE_LAB_IDEATION_SKILL, CREATIVE_LAB_CRITIQUE_SKILL];

/** The bare lowercase id, so case or a `namespace:` prefix cannot disguise a skill. */
export function canonicalSkillId(id: string): string {
  return id.slice(id.lastIndexOf(":") + 1).trim().toLowerCase();
}

export const STUDIO_SKILL_PATTERNS: readonly string[] = [
  "oc-*",
  "hyperframes*",
  "media-use",
  "slideshow",
  "reverse-any-video",
  "style-sampling",
  "remotion-to-hyperframes",
  "motion-doctrine",
  "seam-craft",
  "makemyclip*",
  "editor",
  "browser",
  "browse",
  "open-pencil",
];

export const STUDIO_MCP_PATTERNS: readonly string[] = ["oc-*", "makemyclip*", "browse"];

/** Exact ids, or a prefix when the pattern ends in `*`. */
export function matchesStudioPattern(id: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) =>
    pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern);
}
