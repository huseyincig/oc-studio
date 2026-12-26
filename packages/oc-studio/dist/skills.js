import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { existingMcpSkillDirs } from "./bundled-mcps.js";
function stripQuotes(value) {
    const trimmed = value.trim();
    if (trimmed.length >= 2 &&
        ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
            (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
}
/**
 * Parses the simple YAML frontmatter block at the start of a skill file
 * without external dependencies. Scalar `key: value` pairs are supported,
 * including indented continuation lines folded into the previous value.
 */
export function parseSkillFrontmatter(content) {
    const fields = {};
    const lines = content.split(/\r?\n/);
    if (lines[0]?.trim() !== "---")
        return fields;
    let lastKey;
    for (let index = 1; index < lines.length; index += 1) {
        const line = lines[index] ?? "";
        if (line.trim() === "---")
            break;
        if (/^\s+\S/.test(line) && lastKey) {
            const continuation = line.trim();
            if (continuation.length > 0) {
                fields[lastKey] = `${fields[lastKey] ?? ""} ${continuation}`.trim();
            }
            continue;
        }
        const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
        if (!match) {
            lastKey = undefined;
            continue;
        }
        const key = match[1] ?? "";
        lastKey = key;
        fields[key] = stripQuotes(match[2] ?? "");
    }
    return fields;
}
function skillsRoot(packageRoot) {
    const nested = join(packageRoot, "skills");
    if (existsSync(nested))
        return nested;
    if (basename(packageRoot) === "skills")
        return packageRoot;
    return nested;
}
/**
 * Scans `skills/<dir>/SKILL.md` under the package root and returns the
 * bundled skills sorted by directory name. Missing directories yield an
 * empty list; the directory name is the fallback skill name.
 */
export function loadBundledSkills(packageRoot) {
    const root = skillsRoot(packageRoot);
    return root ? loadSkillsFrom(root) : [];
}
/** The agency skills followed by the skills shipped with each bundled MCP server. */
export function loadAllBundledSkills(packageRoot) {
    const byId = new Map();
    const skills = [...loadBundledSkills(packageRoot), ...existingMcpSkillDirs(packageRoot).flatMap(loadSkillsFrom)];
    for (const skill of skills)
        if (!byId.has(skill.id))
            byId.set(skill.id, skill);
    return [...byId.values()];
}
/** Scans `<root>/<dir>/SKILL.md`. */
export function loadSkillsFrom(root) {
    if (!existsSync(root))
        return [];
    let dirNames = [];
    try {
        dirNames = readdirSync(root, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort((a, b) => a.localeCompare(b));
    }
    catch {
        return [];
    }
    const skills = [];
    for (const dirName of dirNames) {
        const path = join(root, dirName, "SKILL.md");
        if (!existsSync(path))
            continue;
        let content;
        try {
            content = readFileSync(path, "utf8");
        }
        catch {
            continue;
        }
        const frontmatter = parseSkillFrontmatter(content);
        const name = frontmatter.name?.trim() ? frontmatter.name.trim() : dirName;
        const description = frontmatter.description?.trim();
        skills.push({
            id: name,
            name,
            ...(description ? { description } : {}),
            path,
            content,
        });
    }
    return skills;
}
/** A registration left pointing into another npm install of oc-studio. */
function isStaleNpmSkill(existing, path) {
    const current = existing.path;
    if (typeof current !== "string" || current === path)
        return false;
    return /\/node_modules\/oc-studio\/(?:mcps\/[^/]+\/)?skills\/[^/]+\/SKILL\.md$/i.test(current.replace(/\\/g, "/"));
}
/**
 * Adds bundled skills through the skill editor, skipping any skill whose id
 * (or name) is already registered so user skills always shadow bundled ones.
 * A stale npm-installed copy is refreshed in place. Returns the ids that were added.
 */
export function registerBundledSkills(editor, skills) {
    const added = [];
    for (const skill of skills) {
        const existing = editor.get(skill.id);
        if (existing !== undefined && existing !== null) {
            if (isStaleNpmSkill(existing, skill.path)) {
                editor.update?.(skill.id, (current) => Object.assign(current, skill));
            }
            continue;
        }
        if (skill.name !== skill.id) {
            const byName = editor.get(skill.name);
            if (byName !== undefined && byName !== null)
                continue;
        }
        editor.add({
            id: skill.id,
            name: skill.name,
            ...(skill.description ? { description: skill.description } : {}),
            path: skill.path,
            content: skill.content,
        });
        added.push(skill.id);
    }
    return added;
}
//# sourceMappingURL=skills.js.map