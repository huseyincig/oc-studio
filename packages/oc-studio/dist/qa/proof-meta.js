/** Print metadata read from the file's own bytes. Nothing is rendered or converted. */
import { inflateSync } from "node:zlib";
import { pngChunks } from "./proof-png.js";
const dpiOf = (value) => Math.round(value * 10) / 10;
const MAX_PROFILE_BYTES = 8 * 1024 * 1024;
/** The `desc` tag of an ICC profile, in either its v2 or v4 form. */
function iccDescription(profile) {
    if (profile.length < 132)
        return undefined;
    const count = Math.min(profile.readUInt32BE(128), 256);
    for (let index = 0; index < count && 144 + index * 12 <= profile.length; index += 1) {
        const entry = 132 + index * 12;
        if (profile.toString("latin1", entry, entry + 4) !== "desc")
            continue;
        const tag = profile.subarray(profile.readUInt32BE(entry + 4)).subarray(0, profile.readUInt32BE(entry + 8));
        if (tag.length < 12)
            return undefined;
        if (tag.toString("latin1", 0, 4) === "desc") {
            return tag.toString("latin1", 12, 12 + tag.readUInt32BE(8)).replace(/\0+$/, "") || undefined;
        }
        if (tag.toString("latin1", 0, 4) !== "mluc" || tag.length < 28)
            return undefined;
        const text = Buffer.from(tag.subarray(tag.readUInt32BE(24)).subarray(0, tag.readUInt32BE(20)));
        return text.length % 2 === 0 ? text.swap16().toString("utf16le").replace(/\0+$/, "") || undefined : undefined;
    }
    return undefined;
}
function pngMeta(bytes) {
    const meta = { format: "png", iccProfile: false };
    let seenProfile = false;
    let hasSrgbChunk = false;
    for (const { type, data } of pngChunks(bytes)) {
        if (type === "IHDR" && data.length >= 8) {
            meta.width = data.readUInt32BE(0);
            meta.height = data.readUInt32BE(4);
        }
        else if (type === "pHYs" && data.length >= 9 && data[8] === 1) {
            meta.dpiX = dpiOf(data.readUInt32BE(0) * 0.0254);
            meta.dpiY = dpiOf(data.readUInt32BE(4) * 0.0254);
        }
        else if (type === "sRGB") {
            // Per the PNG spec the sRGB chunk takes precedence over an iCCP chunk,
            // whichever order the chunks appear in.
            hasSrgbChunk = true;
            meta.colorProfile = "sRGB";
        }
        else if (type === "iCCP" && !seenProfile) {
            // A PNG holds one profile; repeats would each cost an inflate.
            seenProfile = true;
            const end = data.indexOf(0);
            if (end < 1)
                continue;
            meta.iccProfile = true;
            if (!hasSrgbChunk)
                meta.colorProfile = data.toString("latin1", 0, end);
            try {
                const description = iccDescription(inflateSync(data.subarray(end + 2), { maxOutputLength: MAX_PROFILE_BYTES }));
                // Retained as diagnostic metadata even when an sRGB chunk wins; the
                // winning profile is colorProfile, not this raw ICC description.
                if (description)
                    meta.profileDescription = description;
            }
            catch {
                // A damaged profile still has a name.
            }
        }
    }
    return meta;
}
/** Resolution tags of the first image directory of an EXIF block. */
function exifDpi(tiff) {
    const little = tiff.toString("latin1", 0, 2) === "II";
    const u16 = (at) => (at + 2 > tiff.length ? 0 : little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    const u32 = (at) => (at + 4 > tiff.length ? 0 : little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
    const directory = u32(4);
    let x = 0;
    let y = 0;
    let unit = 2;
    for (let index = 0; index < u16(directory); index += 1) {
        const entry = directory + 2 + index * 12;
        const rational = () => u32(u32(entry + 8)) / (u32(u32(entry + 8) + 4) || 1);
        if (u16(entry) === 0x011a)
            x = rational();
        else if (u16(entry) === 0x011b)
            y = rational();
        else if (u16(entry) === 0x0128)
            unit = u16(entry + 8);
    }
    const scale = unit === 3 ? 2.54 : unit === 2 ? 1 : 0;
    return x && y && scale ? { x: dpiOf(x * scale), y: dpiOf(y * scale) } : undefined;
}
function jpegMeta(bytes) {
    const meta = { format: "jpeg", iccProfile: false };
    const profile = [];
    let jfif;
    let exif;
    for (let offset = 2; offset + 4 <= bytes.length && bytes[offset] === 0xff;) {
        const marker = bytes[offset + 1];
        if (marker === 0xff) {
            offset += 1;
            continue;
        }
        if (marker === 0xda || marker === 0xd9)
            break;
        const length = bytes.readUInt16BE(offset + 2);
        const data = bytes.subarray(offset + 4, offset + 2 + length);
        const tag = data.toString("latin1", 0, 12);
        if (marker === 0xe0 && tag.startsWith("JFIF\0") && data.length >= 12) {
            const scale = data[7] === 1 ? 1 : data[7] === 2 ? 2.54 : 0;
            if (scale)
                jfif = { x: dpiOf(data.readUInt16BE(8) * scale), y: dpiOf(data.readUInt16BE(10) * scale) };
        }
        else if (marker === 0xe1 && tag.startsWith("Exif\0\0")) {
            exif = exifDpi(data.subarray(6));
        }
        else if (marker === 0xe2 && tag === "ICC_PROFILE\0") {
            profile.push([data[12] ?? 0, data.subarray(14)]);
        }
        else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && data.length >= 5) {
            meta.height = data.readUInt16BE(1);
            meta.width = data.readUInt16BE(3);
        }
        offset += 2 + length;
    }
    const dpi = jfif ?? exif;
    if (dpi)
        Object.assign(meta, { dpiX: dpi.x, dpiY: dpi.y });
    if (profile.length > 0) {
        meta.iccProfile = true;
        const description = iccDescription(Buffer.concat(profile.sort((a, b) => a[0] - b[0]).map(([, part]) => part)));
        if (description)
            meta.colorProfile = meta.profileDescription = description;
    }
    return meta;
}
/** Text of compressed object streams, where modern writers keep pages and fonts. */
function objectStreams(bytes, text) {
    const found = [];
    let budget = 64 * 1024 * 1024;
    let attempts = 0;
    let resume = 0;
    for (let at = text.indexOf("/ObjStm"); at >= 0 && budget > 0 && attempts < 256; at = text.indexOf("/ObjStm", resume)) {
        attempts += 1;
        const keyword = text.indexOf("stream", at + 7);
        if (keyword < 0)
            break;
        let start = keyword + 6;
        if (text[start] === "\r")
            start += 1;
        if (text[start] === "\n")
            start += 1;
        const end = text.indexOf("endstream", start);
        if (end < 0)
            break;
        resume = end + "endstream".length;
        // Charged up front, so a stream that fails on size still costs what it was allowed.
        const allowance = Math.min(budget, 8 * 1024 * 1024);
        budget -= allowance;
        try {
            const plain = inflateSync(bytes.subarray(start, end), { maxOutputLength: allowance });
            budget += allowance - plain.length;
            found.push(plain.toString("latin1"));
        }
        catch {
            // Encrypted or differently filtered streams are left unread.
        }
    }
    return found;
}
const BOX = /\/(MediaBox|TrimBox|BleedBox)\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/g;
function pdfMeta(bytes) {
    const raw = bytes.toString("latin1");
    const text = [raw, ...objectStreams(bytes, raw)].join("\n");
    const boxes = {};
    for (const [, name, ...corners] of text.matchAll(BOX)) {
        const [x1, y1, x2, y2] = corners.map(Number);
        const widthPt = Math.round(Math.abs(x2 - x1) * 100) / 100;
        const heightPt = Math.round(Math.abs(y2 - y1) * 100) / 100;
        const list = (boxes[name] ??= []);
        if (list.some((box) => box.widthPt === widthPt && box.heightPt === heightPt))
            continue;
        const mm = (points) => Math.round((points * 254) / 72) / 10;
        list.push({ widthPt, heightPt, widthMm: mm(widthPt), heightMm: mm(heightPt) });
    }
    const fonts = [...text.matchAll(/\/BaseFont\s*\/([^\s/<>[\]()]+)/g)].map(([, name]) => name.replace(/#([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))));
    return {
        format: "pdf",
        pageCount: [...text.matchAll(/\/Type\s*\/Page(?![A-Za-z])/g)].length,
        boxes,
        fonts: [...new Set(fonts)].sort(),
    };
}
/** undefined: not a PNG, JPEG or PDF. */
export function readPrintMeta(bytes) {
    if (bytes.subarray(0, 4).toString("latin1") === "\x89PNG")
        return pngMeta(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8)
        return jpegMeta(bytes);
    if (bytes.subarray(0, 5).toString("latin1") === "%PDF-")
        return pdfMeta(bytes);
    return undefined;
}
//# sourceMappingURL=proof-meta.js.map