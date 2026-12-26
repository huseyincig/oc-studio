/**
 * Runtime skill guard for the studio's own roles: Creative Lab ownership always,
 * the wider scope only when opted in. Other agents are never restricted.
 */
import type { OcStudioConfig } from "./config.js";
export interface SkillScopeConfig {
    mode?: "all" | "studio";
    extraAllowed?: string[];
}
export declare function normalizeSkillScope(raw: unknown, base: SkillScopeConfig | undefined, warnings: string[], label: string): SkillScopeConfig | undefined;
/**
 * Every skill id a `skill` call names. The host may resolve any alias, so this
 * is undefined unless at least one is present and all present ones are readable.
 */
export declare function readSkillIds(input: unknown): string[] | undefined;
export declare function assertSkillScope(event: {
    tool: string;
    input?: unknown;
}, config: OcStudioConfig | undefined, agent: string | undefined): void;
//# sourceMappingURL=skill-scope.d.ts.map