/** Workspace-confined raster loading for `<image>` embedding. */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { resolveWorkspacePath } from "./workspace-paths.js";
export const MAX_EMBED_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_SIDE = 16_384, MAX_IMAGE_PIXELS = 64_000_000;
function sniffJpeg(bytes) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff)
            return null;
        const marker = bytes[offset + 1];
        if (marker === 0xff) {
            offset += 1;
            continue;
        }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return { mimeType: "image/jpeg", height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
        }
        offset += marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8) ? 2 : 2 + bytes.readUInt16BE(offset + 2);
    }
    return null;
}
function sniffWebp(bytes) {
    if (bytes.length < 30)
        return null;
    const chunk = bytes.toString("ascii", 12, 16), mimeType = "image/webp";
    if (chunk === "VP8X")
        return { mimeType, width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    if (chunk === "VP8 ")
        return { mimeType, width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L") {
        const bits = bytes.readUInt32LE(21);
        return { mimeType, width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return null;
}
function sniff(bytes) {
    if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.toString("ascii", 12, 16) === "IHDR")
        return { mimeType: "image/png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    if (bytes[0] === 0xff && bytes[1] === 0xd8)
        return sniffJpeg(bytes);
    if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")
        return sniffWebp(bytes);
    return null;
}
/** Read a PNG/JPEG/WebP inside the workspace (symlinks checked, 4 MiB cap) as a data URI. */
export function loadWorkspaceImage(workspaceRoot, filePath) {
    const { bytes, info } = readWorkspaceImage(workspaceRoot, filePath);
    return { ...info, sizeBytes: bytes.length, dataUri: `data:${info.mimeType};base64,${bytes.toString("base64")}` };
}
/** Same checks as `loadWorkspaceImage`, returning the raw bytes for pixel processing. */
export function readWorkspaceImage(workspaceRoot, filePath) {
    if (typeof filePath !== "string" || !filePath.trim())
        throw new Error("A workspace image `filePath` is required.");
    const resolved = resolveWorkspacePath(workspaceRoot, filePath);
    const fd = openSync(resolved.absolutePath, "r");
    let bytes;
    try {
        const stats = fstatSync(fd);
        if (!stats.isFile())
            throw new Error(`Image is not a regular file: ${resolved.relativePath}`);
        if (stats.size > MAX_EMBED_IMAGE_BYTES)
            throw new Error(`Image exceeds the 4 MiB embed limit: ${resolved.relativePath}`);
        bytes = Buffer.alloc(stats.size);
        let read = 0;
        while (read < bytes.length) {
            const count = readSync(fd, bytes, read, bytes.length - read, read);
            if (count === 0)
                break;
            read += count;
        }
        bytes = bytes.subarray(0, read);
    }
    finally {
        closeSync(fd);
    }
    const info = sniff(bytes);
    if (!info || !(info.width > 0 && info.height > 0))
        throw new Error(`Unsupported or corrupt image (PNG, JPEG or WebP required): ${resolved.relativePath}`);
    if (info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE || info.width * info.height > MAX_IMAGE_PIXELS) {
        throw new Error(`Image dimensions ${info.width}x${info.height} exceed the limit (${MAX_IMAGE_SIDE} px per side, ${MAX_IMAGE_PIXELS} pixels): ${resolved.relativePath}`);
    }
    return { bytes, info };
}
//# sourceMappingURL=image-source.js.map