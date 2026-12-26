/** Skill and MCP server ids the studio uses. A leaf module shared by both isolation layers. */

/** Upstream HyperFrames core skill set (matches HyperFrames `FALLBACK_CORE_SKILLS`). */
export const HYPERFRAMES_CORE_SKILLS = [
  "hyperframes",
  "hyperframes-cli",
  "hyperframes-registry",
  "media-use",
  "reverse-any-video",
  "style-sampling",
] as const;

/** Core skills plus optional upstream skills that are expected, never required. */
export const HYPERFRAMES_ALLOWED_SKILLS = [...HYPERFRAMES_CORE_SKILLS, "remotion-to-hyperframes"] as const;

export const STUDIO_SKILL_PATTERNS: readonly string[] = [
  "oc-*",
  "hyperframes*",
  "media-use",
  "reverse-any-video",
  "style-sampling",
  "remotion-to-hyperframes",
  "motion-doctrine",
  "seam-craft",
  "makemyclip*",
  "editor",
  "browser",
];

export const STUDIO_MCP_PATTERNS: readonly string[] = ["oc-*", "makemyclip*", "browse"];

/** Exact ids, or a prefix when the pattern ends in `*`. */
export function matchesStudioPattern(id: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) =>
    pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern);
}
