/**
 * Pre-flight validation of raster files handed to GIMP's loaders: regular file, size cap, magic-byte format
 * allowlist and header dimensions, read with bounded seeks so nothing is decoded in Node.
 */
import { closeSync, fstatSync, openSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { MAX_PIXELS, PNG_SIGNATURE } from "./png-inspect.js";
import { MAX_DIM } from "./types.js";
export const MAX_IMPORT_BYTES = 256 * 1024 * 1024;
const MAX_HEADER_STEPS = 1024;
function jpegSizes(read) {
    let offset = 2;
    for (let step = 0; step < MAX_HEADER_STEPS; step += 1) {
        const [prefix, marker] = read(offset, 2);
        if (prefix !== 0xff)
            break;
        if (marker === 0xff) {
            offset += 1;
            continue;
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            offset += 2;
            continue;
        }
        if (marker === 0xd9 || marker === 0xda)
            break;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            const frame = read(offset + 5, 4);
            return [[frame.readUInt16BE(2), frame.readUInt16BE(0)]];
        }
        const length = read(offset + 2, 2).readUInt16BE(0);
        if (length < 2)
            break;
        offset += 2 + length;
    }
    return [];
}
function webpSizes(read) {
    const chunk = read(12, 4).toString("latin1");
    if (chunk === "VP8X") {
        const data = read(24, 6);
        return [[data.readUIntLE(0, 3) + 1, data.readUIntLE(3, 3) + 1]];
    }
    if (chunk === "VP8L") {
        const data = read(20, 5);
        if (data[0] !== 0x2f)
            return [];
        const bits = data.readUInt32LE(1);
        return [[(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]];
    }
    if (chunk !== "VP8 ")
        return [];
    const data = read(23, 7);
    if (data[0] !== 0x9d || data[1] !== 0x01 || data[2] !== 0x2a)
        return [];
    return [[data.readUInt16LE(3) & 0x3fff, data.readUInt16LE(5) & 0x3fff]];
}
/** Every page is checked because a loader may allocate any of them. */
function tiffSizes(read, littleEndian) {
    const u16 = (offset) => littleEndian ? read(offset, 2).readUInt16LE(0) : read(offset, 2).readUInt16BE(0);
    const u32 = (offset) => littleEndian ? read(offset, 4).readUInt32LE(0) : read(offset, 4).readUInt32BE(0);
    const sizes = [];
    let ifd = u32(4);
    while (ifd !== 0) {
        if (sizes.length >= MAX_HEADER_STEPS)
            return [];
        const count = u16(ifd);
        let width = 0, height = 0;
        for (let index = 0; index < count; index += 1) {
            const entry = ifd + 2 + index * 12, tag = u16(entry);
            if (tag !== 256 && tag !== 257)
                continue;
            const value = u16(entry + 2) === 3 ? u16(entry + 8) : u32(entry + 8);
            if (tag === 256)
                width = value;
            else
                height = value;
        }
        sizes.push([width, height]);
        ifd = u32(ifd + 2 + count * 12);
    }
    return sizes;
}
function bmpSizes(read) {
    if (read(14, 4).readUInt32LE(0) === 12) {
        const core = read(18, 4);
        return [[core.readUInt16LE(0), core.readUInt16LE(2)]];
    }
    const info = read(18, 8);
    return [[Math.abs(info.readInt32LE(0)), Math.abs(info.readInt32LE(4))]];
}
function detect(magic) {
    if (magic.subarray(0, 8).equals(Buffer.from([...PNG_SIGNATURE])))
        return "png";
    if (magic[0] === 0xff && magic[1] === 0xd8 && magic[2] === 0xff)
        return "jpeg";
    if (magic.toString("latin1", 0, 4) === "RIFF" && magic.toString("latin1", 8, 12) === "WEBP")
        return "webp";
    const order = magic.toString("latin1", 0, 4);
    if (order === "II*\0" || order === "MM\0*")
        return "tiff";
    if (magic.toString("latin1", 0, 2) === "BM")
        return "bmp";
    return undefined;
}
function headerSizes(format, read) {
    if (format === "png") {
        const header = read(12, 12);
        return header.toString("latin1", 0, 4) === "IHDR" ? [[header.readUInt32BE(4), header.readUInt32BE(8)]] : [];
    }
    if (format === "jpeg")
        return jpegSizes(read);
    if (format === "webp")
        return webpSizes(read);
    if (format === "tiff")
        return tiffSizes(read, read(0, 1)[0] === 0x49);
    return bmpSizes(read);
}
/** Throws unless the file is an allowed raster image within the byte, dimension and pixel limits. */
export function assertImportableImage(filePath, allowed = ["png", "jpeg", "webp", "tiff", "bmp"]) {
    const name = path.basename(filePath);
    let isFile = false;
    try {
        isFile = statSync(filePath).isFile();
    }
    catch { /* reported below */ }
    if (!isFile)
        throw new Error(`Image input is not a regular file: ${name}`);
    const descriptor = openSync(filePath, "r");
    try {
        const { size } = fstatSync(descriptor);
        if (size > MAX_IMPORT_BYTES)
            throw new Error(`Image input ${name} exceeds the ${MAX_IMPORT_BYTES} byte limit.`);
        const magic = Buffer.alloc(12);
        readSync(descriptor, magic, 0, magic.length, 0);
        const format = detect(magic);
        if (!format || !allowed.includes(format)) {
            throw new Error(`Unsupported image format for ${name}; allowed: ${allowed.join(", ").toUpperCase()}.`);
        }
        const invalid = () => new Error(`Invalid or truncated ${format.toUpperCase()} header: ${name}`);
        const read = (offset, length) => {
            const buffer = Buffer.alloc(length);
            if (readSync(descriptor, buffer, 0, length, offset) !== length)
                throw invalid();
            return buffer;
        };
        const sizes = headerSizes(format, read);
        if (sizes.length === 0 || sizes.some(([width, height]) => width <= 0 || height <= 0))
            throw invalid();
        for (const [width, height] of sizes) {
            if (width > MAX_DIM || height > MAX_DIM || width * height > MAX_PIXELS) {
                throw new Error(`Image input ${name} is ${width}x${height}, which exceeds ${MAX_DIM}px / ${MAX_PIXELS} pixels.`);
            }
        }
    }
    finally {
        closeSync(descriptor);
    }
}
//# sourceMappingURL=image-input.js.map