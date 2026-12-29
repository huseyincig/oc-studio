/** Optional uv (Python manager): probe, pinned archive install, and the same-batch prerequisite policy. */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, } from "node:fs";
import { tmpdir } from "node:os";
import { failedAction } from "./doctor-apply-results.js";
import { basePathApi, optionalItem, run } from "./doctor-optional-tools.js";
import { isPiperVoicesOnlyPending } from "./doctor-piper-tts.js";
import { extraPathDirs, parseVersionParts, uvBinaryName, uvInstallDir, uvOverride } from "./doctor-probe-helper.js";
import { findOnPath, getEnvValue } from "./doctor-proc.js";
import { assertNoSymlinkAncestors, extractSafeZipArchive } from "./doctor-realesrgan-zip.js";
import { isSeslenPrewarmPending } from "./doctor-seslen-cache.js";
import { extractSafeTarGz } from "./doctor-tar.js";
import { DOCTOR_OPTIONAL_TARGETS } from "./doctor-types.js";
import { downloadBufferWithPolicy, isAllowedGithubReleaseHost } from "./doctor-video-download.js";
import { upstream } from "./upstream-manifest.js";
export { uvBinaryName, uvInstallDir };
const MAX_UV_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const MANUAL = "Install uv manually: https://docs.astral.sh/uv/";
const MISSING = 'Optional fast Python environment manager (uv) is not installed; install with oc_doctor_apply targets: ["uv"] (recommended for seslen-tts, piper-tts, earshot, rembg, pyscenedetect).';
/** Targets whose installers can use uv; yt-dlp only on Linux, where winget and Homebrew are not the route. */
export const PYTHON_UV_CONSUMERS = [
    "rembg", "scenedetect", "seslen-tts", "piper-tts", "earshot", "yt-dlp",
];
function userHome(deps) {
    return (deps.platform === "win32" && getEnvValue(deps.env, "USERPROFILE")?.trim()) || deps.homeDir;
}
const joinFor = (deps, base, ...parts) => basePathApi(deps.platform, base).join(base, ...parts);
async function locateUv(deps) {
    const override = uvOverride(deps);
    if (override)
        return override;
    try {
        return await findOnPath("uv", {
            platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
            extraDirs: extraPathDirs(deps), includeWindowsRegistryRefresh: false,
            ...(deps.signal ? { signal: deps.signal } : {}),
        });
    }
    catch {
        return undefined;
    }
}
function uvAssetFor(deps) {
    const assets = upstream.uv.assets;
    return assets[`${deps.platform}-${deps.arch ?? process.arch}`];
}
/** True for the managed copy, including the user-bin link that points at it. */
function isManaged(deps, path) {
    const managed = joinFor(deps, uvInstallDir(deps), uvBinaryName(deps.platform));
    if (path === managed)
        return true;
    try {
        return realpathSync(path) === realpathSync(managed);
    }
    catch {
        return false;
    }
}
async function uvVersion(deps, path) {
    const result = await run(deps, path, ["--version"], 15_000, tmpdir());
    return result?.ok ? parseVersionParts(result.stdout)?.version ?? "unknown" : undefined;
}
/** Any existing uv is kept as is; only a broken managed copy is offered for repair. */
export async function probeUv(deps) {
    const path = await locateUv(deps);
    const installable = uvAssetFor(deps) !== undefined;
    const unpinned = `No prebuilt uv archive is pinned for ${deps.platform}/${deps.arch ?? process.arch}. ${MANUAL}`;
    if (!path) {
        return optionalItem("uv", {
            fixable: installable,
            optionalState: installable ? "not-installed" : "unavailable",
            summary: installable ? MISSING : unpinned,
        });
    }
    const version = await uvVersion(deps, path);
    if (version === undefined && isManaged(deps, path)) {
        const repair = installable ? 'Repair it with oc_doctor_apply targets: ["uv"].' : unpinned;
        return optionalItem("uv", {
            fixable: installable, optionalState: "needs-repair", path, summary: `The managed uv does not run. ${repair}`,
        });
    }
    const known = version && version !== "unknown" ? version : undefined;
    return optionalItem("uv", {
        fixable: false,
        path,
        ...(known ? { version: known } : {}),
        summary: known ? `uv ${known} is installed.` : "uv is installed (version not verified).",
    });
}
const isRegularFile = (path) => lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
function assertReplaceable(destDir) {
    const existing = lstatSync(destDir, { throwIfNoEntry: false });
    if (existing?.isSymbolicLink())
        throw new Error(`Refusing to replace symlinked path: ${destDir}.`);
    if (existing && !existing.isDirectory())
        throw new Error(`Install destination is not a directory: ${destDir}.`);
}
/** POSIX tarballs nest the binaries in one `uv-<triple>` directory; the Windows zip does not. */
function binaryRoot(deps, stageDir) {
    const name = uvBinaryName(deps.platform);
    if (isRegularFile(joinFor(deps, stageDir, name)))
        return stageDir;
    const [only, ...others] = readdirSync(stageDir);
    if (only && others.length === 0) {
        const child = joinFor(deps, stageDir, only);
        if (lstatSync(child).isDirectory() && isRegularFile(joinFor(deps, child, name)))
            return child;
    }
    throw new Error(`Downloaded uv archive is missing ${name}.`);
}
/** Cleanup must not turn a finished swap into a failure, e.g. on a Windows file lock. */
function discard(path) {
    try {
        rmSync(path, { recursive: true, force: true });
    }
    catch { /* best effort */ }
}
async function installArchive(deps, archive, destDir) {
    const parent = basePathApi(deps.platform, destDir).dirname(destDir);
    assertNoSymlinkAncestors(destDir, "uv install");
    mkdirSync(parent, { recursive: true, mode: 0o755 });
    assertReplaceable(destDir);
    const stage = mkdtempSync(joinFor(deps, parent, ".oc-uv-stage-"));
    try {
        chmodSync(stage, 0o700);
        let extracted = stage;
        if (deps.platform === "win32") {
            extracted = joinFor(deps, stage, "zip");
            extractSafeZipArchive(archive, extracted, { stagePrefix: ".oc-uv-zip-", backupPrefix: ".oc-uv-zip-backup-" });
        }
        else {
            extractSafeTarGz(archive, stage);
        }
        const root = binaryRoot(deps, extracted);
        chmodSync(root, 0o755);
        for (const name of ["uv", "uvx"]) {
            const binary = joinFor(deps, root, name);
            if (deps.platform !== "win32" && isRegularFile(binary))
                chmodSync(binary, 0o755);
        }
        // Planners pick uv up by existence alone, so one that cannot run here (e.g. musl) must not land.
        if (!(await uvVersion(deps, joinFor(deps, root, uvBinaryName(deps.platform))))) {
            throw new Error("The downloaded uv binary does not run on this system.");
        }
        assertNoSymlinkAncestors(destDir, "uv install");
        assertReplaceable(destDir);
        const backup = lstatSync(destDir, { throwIfNoEntry: false })
            ? `${destDir}.oc-uv-backup-${randomBytes(6).toString("hex")}`
            : undefined;
        if (backup)
            renameSync(destDir, backup);
        try {
            renameSync(root, destDir);
        }
        catch (error) {
            if (backup)
                renameSync(backup, destDir);
            throw error;
        }
        if (backup)
            discard(backup);
    }
    finally {
        discard(stage);
    }
}
function linkIfOwned(deps, source, binDir, name) {
    const target = joinFor(deps, binDir, name);
    const existing = lstatSync(target, { throwIfNoEntry: false });
    if (existing) {
        if (!existing.isSymbolicLink())
            return;
        const api = basePathApi(deps.platform, binDir);
        if (!api.resolve(binDir, readlinkSync(target)).startsWith(`${uvInstallDir(deps)}${api.sep}`))
            return;
    }
    const temp = joinFor(deps, binDir, `.${name}-${randomBytes(6).toString("hex")}.tmp`);
    try {
        symlinkSync(source, temp);
        renameSync(temp, target);
    }
    catch (error) {
        try {
            unlinkSync(temp);
        }
        catch { /* never created */ }
        throw error;
    }
}
/** Best-effort exposure in `~/.local/bin`; anything the user already has there stays. */
function exposeUserBin(deps, destDir) {
    const binDir = joinFor(deps, userHome(deps), ".local", "bin");
    for (const tool of ["uv", "uvx"]) {
        const name = deps.platform === "win32" ? `${tool}.exe` : tool;
        try {
            const source = joinFor(deps, destDir, name);
            if (!isRegularFile(source))
                continue;
            mkdirSync(binDir, { recursive: true });
            if (deps.platform === "win32")
                copyFileSync(source, joinFor(deps, binDir, name), constants.COPYFILE_EXCL);
            else
                linkIfOwned(deps, source, binDir, name);
        }
        catch { /* the managed copy remains usable directly */ }
    }
}
export async function applyUvInstall(deps, signal) {
    const target = "uv";
    const active = signal ?? deps.signal;
    const aborted = () => failedAction(target, "uv installation aborted.", "aborted");
    if (active?.aborted)
        return aborted();
    const current = await probeUv(active ? { ...deps, signal: active } : deps);
    if (!current.fixable && current.path) {
        return { target, status: "already_ok", message: `uv is already installed at ${current.path}.` };
    }
    const asset = uvAssetFor(deps);
    if (!asset)
        return failedAction(target, current.summary, "unsupported");
    try {
        const archive = await downloadBufferWithPolicy(deps.fetchImpl, asset.url, {
            allowedHost: isAllowedGithubReleaseHost, maxBytes: MAX_UV_DOWNLOAD_BYTES,
            maxRedirects: 5, timeoutMs: 120_000, ...(active ? { signal: active } : {}),
        });
        const actual = createHash("sha256").update(archive).digest("hex");
        if (actual !== asset.sha256.toLowerCase()) {
            throw new Error(`uv archive SHA-256 mismatch (expected ${asset.sha256}, got ${actual}).`);
        }
        const zip = deps.platform === "win32";
        const magic = zip ? [0x50, 0x4b] : [0x1f, 0x8b];
        if (!magic.every((byte, index) => archive[index] === byte)) {
            throw new Error(`Downloaded uv archive is not a valid ${zip ? "ZIP" : "gzip"} archive.`);
        }
        if (active?.aborted)
            return aborted();
        const destDir = uvInstallDir(deps);
        await installArchive(deps, archive, destDir);
        exposeUserBin(deps, destDir);
        return { target, status: "installed", message: `Installed uv ${upstream.uv.version} to ${destDir}.` };
    }
    catch (error) {
        if (active?.aborted)
            return aborted();
        const detail = error instanceof Error ? error.message : String(error);
        return failedAction(target, `uv installation failed: ${detail} ${MANUAL}`, "command-failed");
    }
}
function needsInstall(target, before, explicitTargets) {
    const item = before.items.find((entry) => entry.target === target);
    if (!item)
        return true;
    if (target === "seslen-tts" && isSeslenPrewarmPending(item))
        return false;
    if (target === "piper-tts" && isPiperVoicesOnlyPending(item))
        return false;
    if (DOCTOR_OPTIONAL_TARGETS.includes(target))
        return item.fixable;
    if (item.status === "unsupported" && !item.fixable)
        return explicitTargets.has(target);
    return item.status !== "ok" && !(item.status === "warning" && !item.fixable);
}
/** Whether a batch should get uv first although nobody asked for it. */
export function shouldAutoInjectUv(selected, before, explicitTargets) {
    if (selected.has("uv"))
        return false;
    if (before.items.find((item) => item.target === "uv")?.fixable !== true)
        return false;
    return PYTHON_UV_CONSUMERS.some((target) => selected.has(target) &&
        (target !== "yt-dlp" || before.platform === "linux") && needsInstall(target, before, explicitTargets));
}
/** Planners select uv by existence alone, so a managed copy that cannot run is moved out of their way. */
async function quarantineBrokenUv(deps) {
    const dir = uvInstallDir(deps);
    const binary = joinFor(deps, dir, uvBinaryName(deps.platform));
    try {
        assertNoSymlinkAncestors(dir, "uv install");
        if (!deps.existsSync(binary) || await uvVersion(deps, binary))
            return;
        try {
            renameSync(dir, `${dir}.broken-${randomBytes(6).toString("hex")}`);
        }
        catch {
            discard(dir);
        }
    }
    catch { /* leave it in place; the consumer then reports its own failure */ }
}
/** An unrequested uv is a convenience: its failure must not fail tools that have their own fallback. */
export async function softenAutoUvFailure(deps, action) {
    if (action.status !== "failed" || action.errorCode === "aborted")
        return action;
    await quarantineBrokenUv(deps);
    return { ...action, status: "skipped", message: `${action.message} Continuing with the system Python or pipx.` };
}
//# sourceMappingURL=doctor-uv.js.map