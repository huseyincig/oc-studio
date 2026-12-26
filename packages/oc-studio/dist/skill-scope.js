import { STUDIO_SKILL_PATTERNS, matchesStudioPattern } from "./studio-allowlist.js";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function normalizeSkillScope(raw, base, warnings, label) {
    if (!isRecord(raw)) {
        warnings.push(`Ignoring invalid ${label}.`);
        return base;
    }
    const next = { ...base };
    if (raw.mode === "all" || raw.mode === "studio")
        next.mode = raw.mode;
    else if (raw.mode !== undefined)
        warnings.push(`Ignoring invalid mode in ${label}.`);
    if (Array.isArray(raw.extraAllowed)) {
        next.extraAllowed = raw.extraAllowed.filter((id) => typeof id === "string" && id.trim().length > 0);
    }
    else if (raw.extraAllowed !== undefined) {
        warnings.push(`Ignoring invalid extraAllowed in ${label}.`);
    }
    return next;
}
/**
 * Every skill id a `skill` call names. The host may resolve any alias, so this
 * is undefined unless at least one is present and all present ones are readable.
 */
export function readSkillIds(input) {
    if (!isRecord(input))
        return undefined;
    const values = [input.id, input.name, input.skill].filter((value) => value !== undefined);
    const ids = values.map((value) => (typeof value === "string" ? value.trim() : ""));
    return ids.length > 0 && ids.every(Boolean) ? ids : undefined;
}
export function assertSkillScope(event, config, agent) {
    const scope = config?.global.skillScope;
    if (scope?.mode !== "studio" || !agent || !Object.hasOwn(config.roles, agent))
        return;
    const input = isRecord(event.input) ? event.input : {};
    const assertAllowed = (id, role) => {
        const allowed = [
            ...STUDIO_SKILL_PATTERNS,
            ...(config.roles[role]?.defaultSkills ?? []),
            ...(scope.extraAllowed ?? []),
        ];
        if (!matchesStudioPattern(id, allowed)) {
            throw new Error(`Skill "${id}" is outside the studio skill scope for ${role} (skillScope.extraAllowed can add it).`);
        }
    };
    if (event.tool === "skill") {
        const ids = readSkillIds(input);
        if (!ids)
            throw new Error("The studio skill scope cannot read a skill id from this call.");
        for (const id of ids)
            assertAllowed(id, agent);
        return;
    }
    const target = input.agent;
    if (event.tool !== "oc_delegate" || typeof target !== "string" || !Object.hasOwn(config.roles, target))
        return;
    for (const id of Array.isArray(input.skills) ? input.skills : []) {
        if (typeof id === "string" && id.trim())
            assertAllowed(id.trim(), target);
    }
}
//# sourceMappingURL=skill-scope.js.map