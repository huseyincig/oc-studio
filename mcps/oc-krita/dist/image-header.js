/** Header-only raster check for imported images, mirroring the bridge loader's allowlist and limits. */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
const MAX_IMAGE_BYTES = 256 * 1024 * 1024, MAX_SIDE = 16384, MAX_PIXELS = 64_000_000;
function jpegSize(read) {
    for (let at = 2, guard = 0; guard < 1024; guard += 1) {
        const head = read(at, 9);
        if (head.length < 4 || head[0] !== 0xff)
            return undefined;
        const marker = head[1];
        if (marker === 0xff) {
            at += 1;
            continue;
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            at += 2;
            continue;
        }
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
            return head.length < 9 ? undefined : [head.readUInt16BE(7), head.readUInt16BE(5)];
        at += 2 + head.readUInt16BE(2);
    }
    return undefined;
}
function webpSize(head) {
    const kind = head.toString("ascii", 12, 16);
    if (head.length < 30)
        return undefined;
    if (kind === "VP8 ")
        return [head.readUInt16LE(26) & 0x3fff, head.readUInt16LE(28) & 0x3fff];
    if (kind === "VP8L") {
        const bits = head.readUInt32LE(21);
        return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    if (kind === "VP8X")
        return [head.readUIntLE(24, 3) + 1, head.readUIntLE(27, 3) + 1];
    return undefined;
}
function tiffSize(head, read) {
    const little = head[0] === 0x49;
    const u16 = (buffer, at) => little ? buffer.readUInt16LE(at) : buffer.readUInt16BE(at);
    const u32 = (buffer, at) => little ? buffer.readUInt32LE(at) : buffer.readUInt32BE(at);
    const offset = u32(head, 4), countBytes = read(offset, 2);
    if (countBytes.length < 2)
        return undefined;
    const entries = read(offset + 2, Math.min(u16(countBytes, 0), 512) * 12);
    let width, height;
    for (let at = 0; at + 12 <= entries.length; at += 12) {
        const tag = u16(entries, at), value = u16(entries, at + 2) === 3 ? u16(entries, at + 8) : u32(entries, at + 8);
        if (tag === 256)
            width = value;
        if (tag === 257)
            height = value;
    }
    return width !== undefined && height !== undefined ? [width, height] : undefined;
}
function dimensions(head, read) {
    const magic = head.toString("latin1", 0, 12);
    if (magic.startsWith("\x89PNG\r\n\x1a\n"))
        return head.length >= 24 && head.toString("ascii", 12, 16) === "IHDR" ? [head.readUInt32BE(16), head.readUInt32BE(20)] : undefined;
    if (magic.startsWith("\xff\xd8\xff"))
        return jpegSize(read);
    if (magic.startsWith("RIFF") && magic.slice(8) === "WEBP")
        return webpSize(head);
    if (magic.startsWith("BM")) {
        if (head.length < 26)
            return undefined;
        return head.readUInt32LE(14) === 12 ? [head.readUInt16LE(18), head.readUInt16LE(20)] : [Math.abs(head.readInt32LE(18)), Math.abs(head.readInt32LE(22))];
    }
    if (magic.startsWith("II*\0") || magic.startsWith("MM\0*"))
        return head.length >= 8 ? tiffSize(head, read) : undefined;
    return null;
}
export function assertImportableRaster(filePath) {
    const fd = openSync(filePath, "r");
    try {
        if (fstatSync(fd).size > MAX_IMAGE_BYTES)
            throw new Error(`Image file exceeds ${MAX_IMAGE_BYTES} bytes: ${filePath}`);
        const read = (position, length) => {
            const buffer = Buffer.alloc(length);
            return buffer.subarray(0, readSync(fd, buffer, 0, length, position));
        };
        const size = dimensions(read(0, 32), read);
        if (size === null)
            throw new Error(`Not a PNG, JPEG, WebP, BMP or TIFF raster image: ${filePath}`);
        if (!size || !(size[0] > 0 && size[1] > 0))
            throw new Error(`Could not read raster image dimensions: ${filePath}`);
        const [width, height] = size;
        if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS)
            throw new Error(`Image ${width}x${height} exceeds the ${MAX_SIDE}px side / ${MAX_PIXELS} pixel limit: ${filePath}`);
    }
    finally {
        closeSync(fd);
    }
}
//# sourceMappingURL=image-header.js.map