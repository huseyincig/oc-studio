import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseProjectId } from "./asset-priority.js";
import { isRealPathContained, realpathOrUndefined } from "./path-containment.js";
import { channelDir, isContainedDirectory, listChannelDirs, resolveWorkspacePath } from "./workspace-assets.js";
const MAX_BRAND_KIT_BYTES = 64 * 1024;
const BRAND_KIT_PATH = "brand/brand-kit.json";
const BRAND_VOICE_PATH = "brand/brand-voice.md";
const BRAND_PROFILE_PATH = "brand/profile.md";
const BRAND_COLOR_PATTERN = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?)\([0-9.,%\s/]+\))$/i;
const NAMED_COLORS = new Set("black white red green blue yellow orange purple pink gray grey brown cyan magenta navy teal lime gold silver maroon olive aqua fuchsia".split(" "));
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function workspaceFile(workspaceDir, relativePath) {
    const resolved = resolveWorkspacePath(workspaceDir, relativePath);
    if (resolved === undefined)
        return undefined;
    try {
        return statSync(resolved).isFile() ? resolved : undefined;
    }
    catch {
        return undefined;
    }
}
/** Reads a whole UTF-8 file, or nothing when it exceeds `maxBytes`. */
export function readCappedText(filePath, maxBytes) {
    let fd;
    try {
        // Windows has no O_NOFOLLOW, so refuse a symlinked leaf before opening.
        if (!lstatSync(filePath).isFile())
            return undefined;
        const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
        fd = openSync(filePath, flags);
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > maxBytes)
            return undefined;
        const buffer = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < buffer.length) {
            const bytes = readSync(fd, buffer, offset, buffer.length - offset, null);
            if (bytes <= 0)
                break;
            offset += bytes;
        }
        return buffer.subarray(0, offset).toString("utf8");
    }
    catch {
        return undefined;
    }
    finally {
        if (fd !== undefined) {
            try {
                closeSync(fd);
            }
            catch { /* Best-effort close only. */ }
        }
    }
}
function collectBrandColors(value, output, seen, depth = 0) {
    if (output.length >= 6 || depth > 4)
        return;
    if (typeof value === "string") {
        const candidate = value.trim();
        if (candidate.length > 0 && candidate.length <= 40 &&
            (BRAND_COLOR_PATTERN.test(candidate) || NAMED_COLORS.has(candidate.toLowerCase())) &&
            !seen.has(candidate)) {
            seen.add(candidate);
            output.push(candidate);
        }
        return;
    }
    if (Array.isArray(value)) {
        for (const item of value)
            collectBrandColors(item, output, seen, depth + 1);
        return;
    }
    if (!isRecord(value))
        return;
    const keys = ["hex", "value", "color"];
    if (keys.some((key) => key in value)) {
        for (const key of keys)
            collectBrandColors(value[key], output, seen, depth + 1);
        return;
    }
    for (const item of Object.values(value))
        collectBrandColors(item, output, seen, depth + 1);
}
const hasBrand = (summary) => summary.hasKit || summary.hasVoice || Boolean(summary.hasProfile);
/** A channel's brand memory; unlike the root's, no link is followed. */
function channelBrand(root, rootReal, channel) {
    if (!channel.subdirs.includes("brand") || !isContainedDirectory(rootReal, join(root, channel.name, "brand"))) {
        return undefined;
    }
    const summary = summarizeBrand(`${channel.name}/`, (relativePath) => {
        const path = join(root, relativePath);
        try {
            return lstatSync(path).isFile() && isRealPathContained(rootReal, path) ? path : undefined;
        }
        catch {
            return undefined;
        }
    });
    return hasBrand(summary) ? summary : undefined;
}
/**
 * Brand kit presence and summary for the Studio state view.
 *
 * A channel project reads its channel's brand, then the root's. Any other
 * specific project reads only the root's.
 *
 * Workspace-wide (empty, "all" or "__brand__"), the root's brand wins if it has
 * one. Otherwise the sole channel with a brand kit is used or, when no channel
 * has a kit, the sole channel with any brand file. The result stays neutral when
 * neither is unique, or when the channel scan was capped.
 */
export function brandSummaryFor(workspaceDir, options = {}) {
    const root = resolve(workspaceDir);
    // A blank directory would resolve to the process cwd.
    const rootReal = workspaceDir.trim() ? realpathOrUndefined(root) : undefined;
    const slug = (options.projectSlug ?? "").trim().toLowerCase();
    const specificProject = slug !== "" && slug !== "all" && slug !== "__brand__";
    const selected = parseProjectId(options.projectSlug ?? "")?.channel;
    if (selected !== undefined && rootReal) {
        const channel = channelDir(root, rootReal, selected);
        const own = channel && channelBrand(root, rootReal, channel);
        if (own)
            return own;
    }
    const top = summarizeBrand("", (relativePath) => workspaceFile(workspaceDir, relativePath));
    if (specificProject || hasBrand(top) || !rootReal)
        return top;
    const { channels, capped } = listChannelDirs(root, rootReal);
    if (capped)
        return top;
    const brands = channels.flatMap((channel) => channelBrand(root, rootReal, channel) ?? []);
    const kits = brands.filter((summary) => summary.hasKit);
    const candidates = kits.length > 0 ? kits : brands;
    return candidates.length === 1 ? candidates[0] : top;
}
function summarizeBrand(prefix, find) {
    const summary = { hasKit: false, hasVoice: false };
    if (find(`${prefix}${BRAND_PROFILE_PATH}`)) {
        summary.hasProfile = true;
        summary.profilePath = `${prefix}${BRAND_PROFILE_PATH}`;
    }
    if (find(`${prefix}${BRAND_VOICE_PATH}`)) {
        summary.hasVoice = true;
        summary.voicePath = `${prefix}${BRAND_VOICE_PATH}`;
    }
    const kitPath = find(`${prefix}${BRAND_KIT_PATH}`);
    if (!kitPath)
        return summary;
    summary.hasKit = true;
    summary.kitPath = `${prefix}${BRAND_KIT_PATH}`;
    const text = readCappedText(kitPath, MAX_BRAND_KIT_BYTES);
    if (text === undefined)
        return summary;
    try {
        const parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
        if (!isRecord(parsed))
            return summary;
        const name = [parsed.client, parsed.name, parsed.brandName].find((entry) => typeof entry === "string" && entry.trim().length > 0);
        if (name !== undefined)
            summary.brandName = name.trim();
        const colors = [];
        const seen = new Set();
        for (const key of ["colors", "palette", "colorPalette"]) {
            collectBrandColors(parsed[key], colors, seen);
            if (colors.length >= 6)
                break;
        }
        if (colors.length > 0)
            summary.colors = colors;
    }
    catch {
        // Invalid or oversized brand kits degrade to a presence-only summary.
    }
    return summary;
}
//# sourceMappingURL=brand-summary.js.map