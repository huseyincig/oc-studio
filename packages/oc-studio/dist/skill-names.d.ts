/** Sanitizing for skill names reported by host events; they reach the GUI and the director. */
export declare const MAX_LOADED_SKILLS = 24;
export declare const MAX_SKILL_NAME_CHARS = 80;
export declare function sanitizeSkillName(value: unknown): string | undefined;
/** Appends a new name in place; returns it, or `undefined` when nothing changed. */
export declare function appendSkillName(list: string[], value: unknown): string | undefined;
export declare function normalizeSkillNames(values: unknown): string[];
//# sourceMappingURL=skill-names.d.ts.map