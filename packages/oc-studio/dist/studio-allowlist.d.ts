/** Skill and MCP server ids the studio uses. A leaf module shared by both isolation layers. */
/** Upstream HyperFrames core skill set (matches HyperFrames `FALLBACK_CORE_SKILLS`). */
export declare const HYPERFRAMES_CORE_SKILLS: readonly ["hyperframes", "hyperframes-cli", "hyperframes-registry", "media-use", "slideshow", "reverse-any-video", "style-sampling"];
/** Core skills plus optional upstream skills that are expected, never required. */
export declare const HYPERFRAMES_ALLOWED_SKILLS: readonly ["hyperframes", "hyperframes-cli", "hyperframes-registry", "media-use", "slideshow", "reverse-any-video", "style-sampling", "remotion-to-hyperframes"];
export declare const CREATIVE_LAB_CHAIR_SKILL = "oc-creative-lab";
export declare const CREATIVE_LAB_IDEATION_SKILL = "oc-creative-ideation";
export declare const CREATIVE_LAB_CRITIQUE_SKILL = "oc-creative-critique";
export declare const CREATIVE_LAB_SEAT_SKILLS: readonly string[];
/** The bare lowercase id, so case or a `namespace:` prefix cannot disguise a skill. */
export declare function canonicalSkillId(id: string): string;
export declare const STUDIO_SKILL_PATTERNS: readonly string[];
export declare const STUDIO_MCP_PATTERNS: readonly string[];
/** Exact ids, or a prefix when the pattern ends in `*`. */
export declare function matchesStudioPattern(id: string, patterns: readonly string[]): boolean;
//# sourceMappingURL=studio-allowlist.d.ts.map