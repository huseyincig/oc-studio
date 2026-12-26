/** OpenCode config locations: candidates per scope, workspace confinement and patch-target selection. */
import { lstatSync, realpathSync } from "node:fs";
import { posix, win32 } from "node:path";
import { pathApiFor } from "./doctor-path.js";
import { getEnvValue } from "./doctor-proc.js";
function lstatSafe(candidatePath) {
    try {
        return lstatSync(candidatePath);
    }
    catch {
        return undefined;
    }
}
function realpathSafe(candidatePath) {
    try {
        return realpathSync(candidatePath);
    }
    catch {
        return undefined;
    }
}
export function isWithinRoot(api, root, target) {
    const normalize = (value) => api === win32 ? value.toLowerCase() : value;
    const rel = api.relative(normalize(api.resolve(root)), normalize(api.resolve(target)));
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${api.sep}`) && !api.isAbsolute(rel));
}
export function isProjectConfigPathConfined(deps, candidatePath) {
    const api = pathApiFor(deps.platform, deps.workspaceDir, candidatePath);
    const workspacePath = api.resolve(deps.workspaceDir);
    const resolvedCandidate = api.resolve(candidatePath);
    if (!isWithinRoot(api, workspacePath, resolvedCandidate))
        return false;
    const realWorkspace = realpathSafe(workspacePath);
    const root = realWorkspace ?? workspacePath;
    const directory = api.dirname(resolvedCandidate);
    const dirStat = lstatSafe(directory);
    if (dirStat !== undefined) {
        const realDir = realpathSafe(directory);
        if (!realDir || !isWithinRoot(api, root, realDir))
            return false;
    }
    const fileStat = lstatSafe(resolvedCandidate);
    if (fileStat !== undefined) {
        const realFile = realpathSafe(resolvedCandidate);
        if (!realFile || !isWithinRoot(api, root, realFile))
            return false;
    }
    return true;
}
function globalConfigDir(deps) {
    const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
    const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
    return xdg ? api.join(xdg, "opencode") : api.join(deps.homeDir, ".config", "opencode");
}
/** Lists project/global opencode.json(c) candidates in stable order for the chosen scope. */
export function opencodeConfigCandidates(deps, scope) {
    const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
    const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
    const projectDir = api.join(deps.workspaceDir, ".opencode");
    const globalDir = globalConfigDir(deps);
    const rawProject = [api.join(projectDir, "opencode.json"), api.join(projectDir, "opencode.jsonc")];
    const project = rawProject.filter((candidate) => isProjectConfigPathConfined(deps, candidate));
    const global = [api.join(globalDir, "opencode.json"), api.join(globalDir, "opencode.jsonc")];
    if (deps.platform === "win32" && !getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim()) {
        const appData = getEnvValue(deps.env, "APPDATA")?.trim();
        if (appData) {
            const fallback = api.join(appData, "opencode");
            global.push(api.join(fallback, "opencode.json"), api.join(fallback, "opencode.jsonc"));
        }
    }
    return {
        project: scope === "global" ? [] : project,
        global: scope === "project" ? [] : global,
    };
}
/** True when the selected config path is one of the project-local config candidates. */
export function isProjectConfigPath(deps, candidatePath) {
    const api = pathApiFor(deps.platform, deps.workspaceDir, candidatePath);
    const normalize = (value) => api === win32 ? value.toLowerCase() : value;
    const target = normalize(api.resolve(candidatePath));
    return opencodeConfigCandidates(deps, "project").project.some((projectPath) => normalize(api.resolve(projectPath)) === target);
}
/** Selects the file `opencode-config` patches: existing project, else existing global, else project default. */
export function selectOpenCodeConfigPath(deps, scope) {
    const candidates = opencodeConfigCandidates(deps, scope);
    for (const candidate of [...candidates.project, ...candidates.global]) {
        try {
            if (deps.existsSync(candidate))
                return candidate;
        }
        catch {
            // Try the next candidate.
        }
    }
    if (scope === "global")
        return candidates.global[0];
    const api = pathApiFor(deps.platform, deps.workspaceDir);
    const fallback = api.join(deps.workspaceDir, ".opencode", "opencode.json");
    if (!isProjectConfigPathConfined(deps, fallback)) {
        const error = new Error(`config-io-error: refusing to use project config path outside workspace: ${fallback}`);
        error.code = "config-io-error";
        throw error;
    }
    return fallback;
}
//# sourceMappingURL=doctor-opencode-paths.js.map