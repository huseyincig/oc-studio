/** Applies the `opencode-config` target: cleanup and repair in every in-scope file, then one patch. */
import { lstatSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { failedAction } from "./doctor-apply-results.js";
import { writeFileAtomicSync } from "./atomic-write.js";
import { removeLegacyEntries } from "./doctor-config-legacy.js";
import { applyOpenCodeConfigPatch, parseJsonc, patchOpenCodeConfigText } from "./doctor-config-patch.js";
import { detectMakeMyClipConfig, inspectOpenCodeConfig, isProjectConfigPath, opencodeConfigCandidates, selectOpenCodeConfigPath, } from "./doctor-opencode-config.js";
function isSymlink(path) {
    try {
        return lstatSync(path).isSymbolicLink();
    }
    catch {
        return false;
    }
}
/**
 * Atomic writes follow links, so a linked file or directory could redirect them anywhere.
 * The workspace itself is the user's choice, not repository content.
 */
const isLinked = (path, workspaceDir) => isSymlink(path) || (resolve(dirname(path)) !== resolve(workspaceDir) && isSymlink(dirname(path)));
/**
 * Removes legacy entries from every in-scope file and repairs managed entries in
 * the files the main patch does not touch.
 */
function fixInScopeFiles(deps, scope, patchPath, warnings) {
    const candidates = opencodeConfigCandidates(deps, scope);
    const cleaned = [];
    const repaired = [];
    for (const path of [...candidates.project, ...candidates.global]) {
        try {
            if (!deps.existsSync(path))
                continue;
            const text = deps.readText(path);
            if (text === undefined)
                continue;
            const legacy = removeLegacyEntries(text);
            let content = legacy.content;
            let patched = false;
            if (path !== patchPath && content.trim().length > 0) {
                const result = patchOpenCodeConfigText(content, {
                    packageRoot: deps.packageRoot,
                    platform: deps.platform,
                    existsSync: deps.existsSync,
                    ensurePlugin: false,
                });
                content = result.content;
                patched = result.changed;
                warnings.push(...result.warnings.map((warning) => `${path}: ${warning}`));
            }
            if (content === text)
                continue;
            if (isLinked(path, deps.workspaceDir)) {
                warnings.push(`Skipped ${path}: refusing to write through a symlink.`);
                continue;
            }
            parseJsonc(content);
            writeFileAtomicSync(path, content);
            if (legacy.removed.length > 0)
                cleaned.push(path);
            if (patched)
                repaired.push(path);
        }
        catch (error) {
            warnings.push(`Legacy cleanup skipped ${path}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    return { cleaned, repaired };
}
export async function applyOpencodeConfig(deps, scope) {
    const target = "opencode-config";
    try {
        const path = selectOpenCodeConfigPath(deps, scope);
        const isProject = isProjectConfigPath(deps, path);
        const makeMyClip = await detectMakeMyClipConfig(deps, isProject);
        const warnings = [];
        const { cleaned, repaired } = fixInScopeFiles(deps, scope, path, warnings);
        const options = {
            path,
            packageRoot: deps.packageRoot,
            platform: deps.platform,
            existsSync: deps.existsSync,
            readText: deps.readText,
            ensurePlugin: !inspectOpenCodeConfig(deps, scope).pluginFound,
            ...(makeMyClip ? { makeMyClip } : {}),
        };
        // A repository can plant a project symlink; a user's linked global dotfile is still followed.
        if (isProject && isLinked(path, deps.workspaceDir) && applyOpenCodeConfigPatch({ ...options, dryRun: true }).changed) {
            throw Object.assign(new Error(`config-io-error: refusing to write through a symlink: ${path}`), {
                code: "config-io-error",
            });
        }
        const result = applyOpenCodeConfigPatch(options);
        try {
            await deps.reloadMcp?.();
        }
        catch { /* best effort */ }
        try {
            await deps.reloadSkill?.();
        }
        catch { /* best effort */ }
        warnings.push(...result.warnings);
        const warningText = warnings.length > 0 ? ` Warnings: ${warnings.join(" ")}` : "";
        if (!result.changed && cleaned.length === 0 && repaired.length === 0) {
            return { target, status: "already_ok", message: `OpenCode configuration already satisfied requirements at ${path}.${warningText}` };
        }
        const cleanupText = cleaned.length > 0 ? ` Removed static 0.1.0 entries from ${cleaned.join(", ")}.` : "";
        const repairText = repaired.length > 0 ? ` Repaired entries in ${repaired.join(", ")}.` : "";
        return { target, status: "fixed", message: `Updated OpenCode configuration at ${path}.${cleanupText}${repairText}${warningText}` };
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const code = error?.code === "config-io-error" ||
            message.startsWith("config-io-error")
            ? "config-io-error"
            : "config-invalid";
        return failedAction(target, `Unable to update OpenCode configuration: ${message}`, code);
    }
}
//# sourceMappingURL=doctor-opencode-apply.js.map