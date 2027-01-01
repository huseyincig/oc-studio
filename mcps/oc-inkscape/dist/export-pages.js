/** File naming and all-or-nothing publication for the `pages_png` export profile. */
import { constants, copyFileSync, existsSync, linkSync, mkdtempSync, renameSync, rmSync, unlinkSync } from "node:fs";
import path from "node:path";
const DEFAULT_PAGE_PATTERN = "page-{page}.png";
const MAX_EXPORT_PAGES = 100;
export function pageFileNames(pattern, count) {
    const template = pattern ?? DEFAULT_PAGE_PATTERN;
    if (!template.includes("{page}") || /[\\/]/.test(template) || !/\.png$/i.test(template)) {
        throw new Error("`pattern` must be a bare .png file name containing {page}.");
    }
    if (count > MAX_EXPORT_PAGES)
        throw new Error(`pages_png exports at most ${MAX_EXPORT_PAGES} pages; the document has ${count}.`);
    return Array.from({ length: count }, (_, index) => template.split("{page}").join(String(index + 1)));
}
/** Move a staged file to `target`, failing with EEXIST instead of replacing anything already there. */
function publishExclusive(staged, target) {
    try {
        try {
            linkSync(staged, target);
        }
        catch (error) {
            const code = error.code;
            if (code !== "EXDEV" && code !== "EPERM")
                throw error;
            copyFileSync(staged, target, constants.COPYFILE_EXCL);
        }
    }
    catch (error) {
        if (error.code !== "EEXIST")
            throw error;
        throw new Error(`Refusing to overwrite existing file without overwrite: ${target}`, { cause: error });
    }
}
/**
 * Render every target into a staging directory beside it, then move them into place together.
 * A failure leaves the targets as they were. All targets must share one directory.
 */
export async function publishStaged(targets, render, beforePublish, overwrite) {
    const staging = mkdtempSync(path.join(path.dirname(targets[0]), "oc-tmp-pages-"));
    let keepStaging = false;
    try {
        const staged = targets.map((target) => path.join(staging, path.basename(target))), results = [];
        for (let index = 0; index < targets.length; index += 1)
            results.push(await render(index, staged[index]));
        beforePublish();
        const undo = [];
        try {
            targets.forEach((target, index) => {
                if (!overwrite) {
                    publishExclusive(staged[index], target);
                    undo.push(() => unlinkSync(target));
                    unlinkSync(staged[index]);
                    return;
                }
                if (existsSync(target)) {
                    const backup = `${staged[index]}.bak`;
                    renameSync(target, backup);
                    undo.push(() => renameSync(backup, target));
                }
                renameSync(staged[index], target);
                undo.push(() => unlinkSync(target));
            });
        }
        catch (error) {
            for (const step of undo.reverse()) {
                try {
                    step();
                }
                catch {
                    keepStaging = true;
                }
            }
            if (keepStaging)
                throw new Error(`Page export failed and previous files could not all be restored; backups remain in ${staging}.`, { cause: error });
            throw error;
        }
        return results;
    }
    finally {
        if (!keepStaging)
            rmSync(staging, { recursive: true, force: true });
    }
}
//# sourceMappingURL=export-pages.js.map