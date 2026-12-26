/** Finds and removes the static entries oc-studio 0.1.0 wrote for its npm-installed MCPs and skills. */
import { OPENCODE_MCP_SERVERS, npmManagedServerOf } from "../bundled-mcps.js";
import { deleteJsonProperty, findJsonProperty, mapJsonArrayStrings, parseJsonc, scanJsonObject, skipJsonTrivia, } from "./doctor-jsonc.js";
const DEFAULT_KEYS = new Set(["type", "command", "protocol", "enabled"]);
const SKILL_ARRAYS = [["skills"], ["skills", "paths"]];
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Anything the user added or changed keeps the entry. */
function isUntouchedDefault(entry, server) {
    if (!isRecord(entry) || Object.keys(entry).some((key) => !DEFAULT_KEYS.has(key)))
        return false;
    if (entry.type !== "local")
        return false;
    if (entry.protocol !== undefined && entry.protocol !== "legacy")
        return false;
    if (entry.enabled !== undefined && entry.enabled !== true)
        return false;
    const command = entry.command;
    return Array.isArray(command) && command.length === 2 && command[0] === "node" &&
        typeof command[1] === "string" && npmManagedServerOf(command[1], "dist/index.js") === server;
}
function valueAt(data, path) {
    return path.reduce((node, key) => (isRecord(node) ? node[key] : undefined), data);
}
export function findLegacyEntries(data) {
    const found = [];
    for (const base of [["mcp", "servers"], ["mcp"]]) {
        for (const server of OPENCODE_MCP_SERVERS) {
            const path = [...base, server];
            if (isUntouchedDefault(valueAt(data, path), server))
                found.push({ path, label: path.join(".") });
        }
    }
    for (const path of SKILL_ARRAYS) {
        const list = valueAt(data, path);
        if (!Array.isArray(list))
            continue;
        for (const value of list) {
            if (typeof value !== "string" || !npmManagedServerOf(value, "skills"))
                continue;
            found.push({ path, value, label: `${path.join(".")}: ${value}` });
        }
    }
    return found;
}
function locate(text, path) {
    let open = skipJsonTrivia(text, 0);
    for (let depth = 0; depth < path.length; depth += 1) {
        if (text[open] !== "{")
            return undefined;
        const scan = scanJsonObject(text, open);
        const prop = findJsonProperty(scan, path[depth]);
        if (!prop)
            return undefined;
        if (depth === path.length - 1)
            return { scan, prop };
        open = skipJsonTrivia(text, prop.valueStart);
    }
    return undefined;
}
/** Removes emptied containers, walking up; one still holding a comment is kept. */
function pruneEmptied(text, path) {
    let result = text;
    for (let length = path.length; length > 0; length -= 1) {
        const at = locate(result, path.slice(0, length));
        if (!at || result.slice(at.prop.valueStart + 1, at.prop.valueEnd - 1).trim() !== "")
            break;
        result = deleteJsonProperty(result, at.scan, at.prop);
    }
    return result;
}
export function removeLegacyEntries(input) {
    const entries = findLegacyEntries(parseJsonc(input));
    let content = input;
    for (const entry of entries) {
        const at = locate(content, entry.path);
        if (!at)
            continue;
        if (entry.value === undefined) {
            content = deleteJsonProperty(content, at.scan, at.prop);
            content = pruneEmptied(content, entry.path.slice(0, -1));
        }
        else {
            content = mapJsonArrayStrings(content, at.prop, (value) => (value === entry.value ? null : undefined));
            content = pruneEmptied(content, entry.path);
        }
    }
    return { content, removed: entries.map((entry) => entry.label) };
}
//# sourceMappingURL=doctor-config-legacy.js.map